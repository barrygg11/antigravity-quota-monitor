import * as vscode from 'vscode';
import { LogLevel } from '../core/types';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export class LogService implements vscode.Disposable {
  private readonly channel: vscode.OutputChannel;
  private level: LogLevel = 'info';

  constructor() {
    this.channel = vscode.window.createOutputChannel('Antigravity Quota Monitor');
  }

  setLevel(level: LogLevel): void {
    this.level = level;
  }

  show(): void {
    this.channel.show(true);
  }

  debug(msg: string): void {
    this.write('debug', msg);
  }

  info(msg: string): void {
    this.write('info', msg);
  }

  warn(msg: string): void {
    this.write('warn', msg);
  }

  error(msg: string, err?: unknown): void {
    const suffix = err instanceof Error ? ` — ${err.message}` : err ? ` — ${String(err)}` : '';
    this.write('error', `${msg}${suffix}`);
  }

  private write(level: LogLevel, msg: string): void {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[this.level]) {
      return;
    }
    const ts = new Date().toISOString();
    this.channel.appendLine(`[${ts}] [${level.toUpperCase()}] ${msg}`);
  }

  dispose(): void {
    this.channel.dispose();
  }
}
