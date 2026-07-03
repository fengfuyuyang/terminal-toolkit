import * as vscode from 'vscode';
import { logKeepAlive, toHex, formatDurationSec } from './logger';

export interface KeepAliveEntry {
  timer: ReturnType<typeof setInterval>;
  intervalSec: number;
  signal: string;
  pid?: number;
  sentCount: number;
  startedAt: number;
}

const timers = new Map<vscode.Terminal, KeepAliveEntry>();

let statusBar: vscode.StatusBarItem | undefined;

export function initKeepAlive(context: vscode.ExtensionContext): void {
  if (!statusBar) {
    statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    context.subscriptions.push(statusBar);
  }
  context.subscriptions.push(
    vscode.window.onDidCloseTerminal(terminal => stopKeepAlive(terminal))
  );
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTerminal(() => refreshStatusBar())
  );
}

export function refreshStatusBar(): void {
  if (!statusBar) { return; }
  const active = vscode.window.activeTerminal;
  if (active && timers.has(active)) {
    const { intervalSec } = timers.get(active)!;
    statusBar.text = `$(pulse) 保活中 ${intervalSec}s`;
    statusBar.tooltip = `终端「${active.name}」保活运行中，每 ${intervalSec} 秒发送一次信号\n点击停止保活`;
    statusBar.command = 'terminalToolkit.stopKeepAlive';
    statusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    statusBar.show();
  } else {
    statusBar.hide();
  }
}

export function getGlobalKeepAliveSignal(): string {
  return vscode.workspace
    .getConfiguration('terminalToolkit')
    .get<string>('keepAliveSignal', ' \b');
}

export function startKeepAlive(
  terminal: vscode.Terminal,
  intervalSec: number,
  signal: string
): void {
  stopKeepAlive(terminal);

  const entry: KeepAliveEntry = {
    timer: setInterval(() => {
      try {
        terminal.sendText(signal, false);
        entry.sentCount += 1;
        logKeepAlive(
          `#${entry.sentCount} 已发送保活信号 → 终端「${terminal.name}」(${toHex(signal)})`
        );
      } catch (err) {
        logKeepAlive(
          `保活失败 → 终端「${terminal.name}」: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }, intervalSec * 1000),
    intervalSec,
    signal,
    pid: undefined,
    sentCount: 0,
    startedAt: Date.now()
  };
  timers.set(terminal, entry);

  // 终端 pid 是 Promise<number | undefined>，等解析后再打启动日志，避免 pid=? 总是显示
  Promise.resolve(terminal.processId).then(
    p => {
      entry.pid = p ?? undefined;
      logKeepAlive(
        `启动保活 → 终端「${terminal.name}」(pid=${entry.pid ?? '?'}），间隔 ${intervalSec}s，信号=${toHex(signal)}`
      );
    },
    err => {
      logKeepAlive(
        `启动保活 → 终端「${terminal.name}」(pid 解析失败: ${err instanceof Error ? err.message : String(err)}），间隔 ${intervalSec}s，信号=${toHex(signal)}`
      );
    }
  );

  refreshStatusBar();
}

export function stopKeepAlive(terminal: vscode.Terminal): void {
  const entry = timers.get(terminal);
  if (!entry) { return; }
  clearInterval(entry.timer);
  timers.delete(terminal);
  const durationSec = Math.floor((Date.now() - entry.startedAt) / 1000);
  logKeepAlive(
    `停止保活 → 终端「${terminal.name}」(pid=${entry.pid ?? '?'}），累计发送 ${entry.sentCount} 次，运行 ${formatDurationSec(durationSec)}`
  );
  refreshStatusBar();
}

export function getKeepAliveEntry(terminal: vscode.Terminal): KeepAliveEntry | undefined {
  return timers.get(terminal);
}
