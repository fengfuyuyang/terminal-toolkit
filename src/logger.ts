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

export function logKeepAlive(message: string): void {
  write('KeepAlive', message);
}

export function logCommand(message: string): void {
  write('Command', message);
}

/**
 * 将字节串转为可读 hex，例如 " \b" -> "0x20 0x08"
 */
export function toHex(s: string): string {
  return Array.from(s)
    .map(ch => '0x' + ch.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

/**
 * 将秒数格式化为人类可读的时长，例如 125 -> "2分5秒"
 */
export function formatDurationSec(sec: number): string {
  if (sec < 60) { return `${sec}秒`; }
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) { return s ? `${m}分${s}秒` : `${m}分钟`; }
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h}小时${mm}分钟` : `${h}小时`;
}
