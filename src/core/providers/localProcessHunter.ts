import { exec } from 'child_process';
import { promisify } from 'util';
import * as https from 'https';
import * as http from 'http';

const execAsync = promisify(exec);

export interface DiscoveredLocalServer {
  pid: number;
  port: number;
  csrfToken: string;
  protocol: 'https' | 'http';
}

const PROCESS_NAMES = {
  win32: 'language_server_windows_x64.exe',
  darwinArm: 'language_server_macos_arm',
  darwinX64: 'language_server_macos',
  linux: 'language_server_linux',
} as const;

const CMD_TIMEOUT_MS = 12_000;
const PROBE_TIMEOUT_MS = 3_500;

export class LocalProcessHunter {
  async discover(): Promise<DiscoveredLocalServer | null> {
    const candidates = await this.findCandidates();
    for (const candidate of candidates) {
      const ports = await this.findListeningPorts(candidate.pid);
      for (const port of ports) {
        const protocol = await this.probeServer(port, candidate.csrfToken);
        if (protocol) {
          return {
            pid: candidate.pid,
            port,
            csrfToken: candidate.csrfToken,
            protocol,
          };
        }
      }
    }
    return null;
  }

  private getTargetProcessName(): string {
    if (process.platform === 'win32') {
      return PROCESS_NAMES.win32;
    }
    if (process.platform === 'darwin') {
      return process.arch === 'arm64' ? PROCESS_NAMES.darwinArm : PROCESS_NAMES.darwinX64;
    }
    return PROCESS_NAMES.linux;
  }

  private async findCandidates(): Promise<Array<{ pid: number; ppid: number; csrfToken: string }>> {
    const target = this.getTargetProcessName();
    try {
      const cmd =
        process.platform === 'win32'
          ? `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*csrf_token*' } | Select-Object ProcessId, ParentProcessId, CommandLine | ConvertTo-Json -Compress"`
          : // Use -ww so macOS/Linux never truncates --csrf_token
            `ps -ww -eo pid,ppid,args | grep -E "${target}|language_server|csrf_token" | grep -v grep`;

      const { stdout } = await execAsync(cmd, { timeout: CMD_TIMEOUT_MS });
      if (!stdout.trim()) {
        return [];
      }

      if (process.platform === 'win32') {
        const parsed = JSON.parse(stdout) as
          | { ProcessId: number; ParentProcessId?: number; CommandLine: string }
          | Array<{ ProcessId: number; ParentProcessId?: number; CommandLine: string }>;
        const items = Array.isArray(parsed) ? parsed : [parsed];
        return items
          .map((item) => {
            const token = extractCsrfToken(item.CommandLine || '');
            return token
              ? { pid: item.ProcessId, ppid: item.ParentProcessId ?? 0, csrfToken: token }
              : null;
          })
          .filter((v): v is { pid: number; ppid: number; csrfToken: string } => v !== null)
          .sort((a, b) => b.pid - a.pid);
      }

      const results: Array<{ pid: number; ppid: number; csrfToken: string; isAntigravity: boolean }> =
        [];
      for (const line of stdout.split('\n')) {
        const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
        if (!match) {
          continue;
        }
        const pid = Number(match[1]);
        const ppid = Number(match[2]);
        const args = match[3];
        const token = extractCsrfToken(args);
        if (Number.isFinite(pid) && token) {
          const isAntigravity = /antigravity|agy/i.test(args);
          results.push({ pid, ppid, csrfToken: token, isAntigravity });
        }
      }

      // Prioritize Antigravity processes, non-orphan processes, and newest PID
      return results.sort((a, b) => {
        if (a.isAntigravity !== b.isAntigravity) {
          return a.isAntigravity ? -1 : 1;
        }
        const aOrphan = a.ppid <= 1 ? 1 : 0;
        const bOrphan = b.ppid <= 1 ? 1 : 0;
        if (aOrphan !== bOrphan) {
          return aOrphan - bOrphan;
        }
        return b.pid - a.pid;
      });
    } catch {
      return [];
    }
  }

  private async findListeningPorts(pid: number): Promise<number[]> {
    try {
      const cmd =
        process.platform === 'win32'
          ? `netstat -ano | findstr LISTENING | findstr ${pid}`
          : process.platform === 'darwin'
            ? `lsof -nP -a -p ${pid} -iTCP -sTCP:LISTEN 2>/dev/null`
            : `ss -tlpn 2>/dev/null | grep "pid=${pid}" || lsof -nP -a -p ${pid} -iTCP -sTCP:LISTEN 2>/dev/null`;

      const { stdout } = await execAsync(cmd, { timeout: CMD_TIMEOUT_MS });
      const ports = new Set<number>();
      for (const line of stdout.split('\n')) {
        const matches = line.matchAll(/(?:127\.0\.0\.1|localhost|\[::1\]|\*):(\d+)/g);
        for (const m of matches) {
          const port = Number(m[1]);
          if (port > 1024 && port < 65536) {
            ports.add(port);
          }
        }
      }
      return Array.from(ports);
    } catch {
      return [];
    }
  }

  private async probeServer(port: number, csrfToken: string): Promise<'https' | 'http' | null> {
    for (const protocol of ['https', 'http'] as const) {
      const ok = await this.tryPing(protocol, port, csrfToken);
      if (ok) {
        return protocol;
      }
    }
    return null;
  }

  private tryPing(protocol: 'https' | 'http', port: number, csrfToken: string): Promise<boolean> {
    return new Promise((resolve) => {
      const client = protocol === 'https' ? https : http;
      const body = JSON.stringify({ wrapper_data: {} });
      const req = client.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/exa.language_server_pb.LanguageServerService/GetUnleashData',
          method: 'POST',
          timeout: PROBE_TIMEOUT_MS,
          rejectUnauthorized: false,
          agent: false,
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'X-Codeium-Csrf-Token': csrfToken,
            'Content-Length': Buffer.byteLength(body),
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode === 200);
        },
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.write(body);
      req.end();
    });
  }
}

export function extractCsrfToken(commandLine: string): string | null {
  const match = commandLine.match(/--csrf_token(?:=|\s+)([^\s"']+)/);
  return match ? match[1] : null;
}
