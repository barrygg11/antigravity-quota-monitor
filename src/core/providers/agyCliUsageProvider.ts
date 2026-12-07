import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const execFileAsync = promisify(execFile);

export interface AgyUsageReport {
  status?: string;
  command?: {
    name?: string;
    data?: {
      description?: string;
      groups?: Array<{
        name?: string;
        displayName?: string;
        description?: string;
        buckets?: Array<{
          id?: string;
          bucketId?: string;
          name?: string;
          displayName?: string;
          description?: string;
          window?: string;
          remaining_fraction?: number;
          remainingFraction?: number;
          reset_time?: string;
          resetTime?: string;
          disabled?: boolean;
        }>;
      }>;
    };
  };
}

function findAgyBinary(): string | null {
  const home = os.homedir();
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(home, '.gemini', 'bin', 'agy.exe'),
          path.join(home, '.gemini', 'bin', 'agy.cmd'),
        ]
      : [
          path.join(home, '.gemini', 'bin', 'agy'),
          '/usr/local/bin/agy',
          '/opt/homebrew/bin/agy',
        ];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return null;
}

/**
 * Queries the official Antigravity CLI (`agy -p /usage --output-format json`)
 * to obtain complete 5-hour AND weekly quota summaries (including Gemini Weekly Limit & exact reset timestamp).
 */
export async function fetchAgyCliQuotaSummary(
  timeoutMs: number = 15_000,
): Promise<{ description?: string; groups?: unknown[] } | null> {
  const binary = findAgyBinary();
  if (!binary) {
    return null;
  }

  try {
    const { stdout } = await execFileAsync(
      binary,
      ['-p', '/usage', '--output-format', 'json', '--print-timeout', '12s'],
      {
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      },
    );

    const trimmed = stdout.trim();
    const jsonStart = trimmed.indexOf('{');
    if (jsonStart < 0) {
      return null;
    }

    const parsed = JSON.parse(trimmed.slice(jsonStart)) as AgyUsageReport;
    if (parsed.status !== 'SUCCESS' || parsed.command?.name !== 'usage') {
      return null;
    }
    const data = parsed.command.data;
    if (!data || !Array.isArray(data.groups) || data.groups.length === 0) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}
