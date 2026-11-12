import * as vscode from 'vscode';

let channel: vscode.OutputChannel | undefined;

export function initLogger(context: vscode.ExtensionContext): void {
  if (channel) { return; }
  channel = vscode.window.createOutputChannel('Terminal Toolkit');
  context.subscriptions.push(channel);
}

function formatTime(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function write(category: string, message: string): void {
  channel?.appendLine(`[${formatTime()}][${category}] ${message}`);
}

export function logCommand(message: string): void {
  write('Command', message);
}
