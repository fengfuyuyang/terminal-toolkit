import * as vscode from 'vscode';
import {
  CommandsProvider,
  CommandConfig,
  normalizeCommands,
  extractCommandOptions,
  getSlotKeybindingLabel
} from './commandsProvider';
import { resolveAllCommands, isPasswordField, PLACEHOLDER_REGEX } from './placeholders';
import {
  initKeepAlive,
  startKeepAlive,
  stopKeepAlive,
  refreshStatusBar,
  getKeepAliveEntry,
  getGlobalKeepAliveSignal
} from './keepAlive';
import { initLogger, logCommand } from './logger';

/**
 * 判断命令是否为 SSH 命令（需要等待密码提示）
 * 匹配 ssh [options] [user@]host 形式，排除 sshpass
 */
function isSshCommand(cmd: string): boolean {
  const trimmed = cmd.trim();
  if (/^sshpass\b/.test(trimmed)) { return false; }
  return /^ssh\s+/.test(trimmed);
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 将占位符值映射格式化为日志字符串，密码字段脱敏为 ***
 */
function formatPlaceholderLog(values: Map<string, string>): string {
  if (values.size === 0) { return ''; }
  return Array.from(values.entries())
    .map(([k, v]) => `${k}=${isPasswordField(k) ? '***' : v}`)
    .join(', ');
}

export function activate(context: vscode.ExtensionContext) {
  console.log('Terminal Toolkit 插件已激活');

  initLogger(context);
  initKeepAlive(context);

  const commandsProvider = new CommandsProvider(context);

  const treeView = vscode.window.createTreeView('terminalToolkitView', {
    treeDataProvider: commandsProvider,
    showCollapseAll: false
  });

  const runCommandDisposable = vscode.commands.registerCommand(
    'terminalToolkit.runCommand',
    async (commandConfig: CommandConfig) => {
      if (!commandConfig || (typeof commandConfig === 'string' && commandConfig.trim() === '')) {
        return;
      }

      const cmds = normalizeCommands(commandConfig);
      if (cmds.length === 0) { return; }

      const resolvedResult = await resolveAllCommands(cmds);
      if (resolvedResult === undefined) { return; }
      const { resolved: resolvedCmds, values } = resolvedResult;

      const opts = extractCommandOptions(commandConfig);

      const alias = commandsProvider.findAliasFor(commandConfig) ?? '(未命名)';

      let terminal: vscode.Terminal;
      if (opts.newTerminal) {
        const termName = opts.terminalName || 'Terminal Toolkit';
        terminal = vscode.window.createTerminal(termName);
        terminal.show(true);
        logCommand(`执行命令「${alias}」→ 新建终端「${termName}」`);
        if (opts.newTerminalDelay && opts.newTerminalDelay > 0) {
          logCommand(`新建终端「${termName}」，启动延迟 ${opts.newTerminalDelay}ms`);
          await delay(opts.newTerminalDelay);
        }
      } else {
        terminal = vscode.window.activeTerminal
          ?? vscode.window.createTerminal('Terminal Toolkit');
        terminal.show(true);
        logCommand(`执行命令「${alias}」→ 终端「${terminal.name}」`);
      }

      const placeholderLog = formatPlaceholderLog(values);
      if (placeholderLog) {
        logCommand(`占位符已填充: ${placeholderLog}`);
      }

      if (opts.keepAlive && opts.keepAlive > 0) {
        const signal = opts.keepAliveSignal ?? getGlobalKeepAliveSignal();
        startKeepAlive(terminal, opts.keepAlive, signal);
      }

      // 是否为密码行（用于日志脱敏）：
      //   1) 原始命令含 ${input:密码字段} 占位符 → 是密码
      //   2) 紧跟一条 ssh 命令、且自身不是 ssh/sshpass → 是密码（适配"ssh + 字面量密码"的两行写法）
      const isPasswordLine = (i: number): boolean => {
        const original = cmds[i];
        const m = original.match(PLACEHOLDER_REGEX);
        PLACEHOLDER_REGEX.lastIndex = 0;
        if (m && m.some(token => {
          const name = token.replace(/^\$\{input:/, '').replace(/[}:].*$/, '');
          return isPasswordField(name);
        })) {
          return true;
        }
        if (i > 0 && isSshCommand(resolvedCmds[i - 1]) && !isSshCommand(resolvedCmds[i])) {
          return true;
        }
        return false;
      };

      for (let i = 0; i < resolvedCmds.length; i++) {
        const cmd = resolvedCmds[i];
        logCommand(`发送 [${i + 1}/${resolvedCmds.length}]: ${isPasswordLine(i) ? '***' : cmd}`);
        terminal.sendText(cmd);

        if (isSshCommand(cmd) && i + 1 < resolvedCmds.length) {
          const sshPasswordDelay = vscode.workspace
            .getConfiguration('terminalToolkit')
            .get<number>('sshPasswordDelay', 2000);
          logCommand(`检测到 SSH 命令，等待 ${sshPasswordDelay}ms 后发送密码`);
          await delay(sshPasswordDelay);
        }
      }
    }
  );

  const startKeepAliveDisposable = vscode.commands.registerCommand(
    'terminalToolkit.startKeepAlive',
    async () => {
      const active = vscode.window.activeTerminal;
      if (!active) {
        vscode.window.showWarningMessage('没有活动的终端，请先打开或切换到需要保活的终端。');
        return;
      }

      const existing = getKeepAliveEntry(active);
      if (existing) {
        const choice = await vscode.window.showInformationMessage(
          `终端「${active.name}」保活已在运行（每 ${existing.intervalSec} 秒）。`,
          { modal: false },
          '重新设置间隔',
          '停止保活'
        );
        if (choice === '停止保活') {
          stopKeepAlive(active);
          vscode.window.showInformationMessage(`已停止终端「${active.name}」的保活。`);
          return;
        }
        if (choice !== '重新设置间隔') {
          return;
        }
      }

      const input = await vscode.window.showInputBox({
        title: '启动终端保活',
        prompt: `为终端「${active.name}」设置保活间隔（秒）`,
        value: String(existing?.intervalSec ?? 60),
        placeHolder: '例如：60（每 60 秒发送一次保活信号）',
        ignoreFocusOut: true,
        validateInput: v => {
          const n = Number(v);
          if (!v || isNaN(n) || n <= 0) { return '请输入大于 0 的整数秒数'; }
          return undefined;
        }
      });
      if (input === undefined) { return; }
      const intervalSec = Math.max(1, Math.floor(Number(input)));
      const signal = getGlobalKeepAliveSignal();
      startKeepAlive(active, intervalSec, signal);
      vscode.window.showInformationMessage(
        `已为终端「${active.name}」启动保活，每 ${intervalSec} 秒发送一次保活信号。`
      );
    }
  );

  const stopKeepAliveDisposable = vscode.commands.registerCommand(
    'terminalToolkit.stopKeepAlive',
    () => {
      const active = vscode.window.activeTerminal;
      if (!active) {
        vscode.window.showWarningMessage('没有活动的终端。');
        return;
      }
      if (getKeepAliveEntry(active)) {
        stopKeepAlive(active);
        vscode.window.showInformationMessage(`已停止终端「${active.name}」的保活。`);
      } else {
        vscode.window.showInformationMessage(`终端「${active.name}」没有运行中的保活。`);
      }
    }
  );

  const refreshDisposable = vscode.commands.registerCommand(
    'terminalToolkit.refreshCommands',
    () => {
      commandsProvider.refresh();
      vscode.window.showInformationMessage('命令列表已刷新');
    }
  );

  const openConfigDisposable = vscode.commands.registerCommand(
    'terminalToolkit.openConfig',
    () => commandsProvider.openConfigFile()
  );

  const slotDisposables = Array.from({ length: 9 }, (_, i) => {
    const slotNum = i + 1;
    return vscode.commands.registerCommand(
      `terminalToolkit.runSlot${slotNum}`,
      async () => {
        const slotConfig = commandsProvider.getSlotCommand(slotNum);
        if (!slotConfig) {
          vscode.window.showWarningMessage(
            `快捷键槽位 ${slotNum}（${getSlotKeybindingLabel(slotNum)}）未绑定任何命令。\n` +
            `请在配置文件中为命令添加 "slot": ${slotNum} 字段。`
          );
          return;
        }
        await vscode.commands.executeCommand('terminalToolkit.runCommand', slotConfig);
      }
    );
  });

  context.subscriptions.push(
    treeView,
    runCommandDisposable,
    startKeepAliveDisposable,
    stopKeepAliveDisposable,
    refreshDisposable,
    openConfigDisposable,
    ...slotDisposables
  );
}

export function deactivate() {
  console.log('Terminal Toolkit 插件已停用');
}
