import * as vscode from 'vscode';
import {
  CommandsProvider,
  CommandConfig,
  normalizeCommands,
  extractCommandOptions,
  getSlotKeybindingLabel
} from './commandsProvider';
import { resolveAllCommands } from './placeholders';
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

export function activate(context: vscode.ExtensionContext) {
  console.log('Terminal Toolkit 插件已激活');

  initLogger(context);

  const commandsProvider = new CommandsProvider();

  const treeView = vscode.window.createTreeView('terminal-toolkit.commandsView', {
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
        const startupDelay = opts.newTerminalDelay;
        if (typeof startupDelay === 'number' && Number.isFinite(startupDelay) && startupDelay > 0) {
          logCommand(`新建终端「${termName}」，启动延迟 ${startupDelay}ms`);
          await delay(startupDelay);
        }
      } else {
        terminal = vscode.window.activeTerminal
          ?? vscode.window.createTerminal('Terminal Toolkit');
        terminal.show(true);
        logCommand(`执行命令「${alias}」→ 终端「${terminal.name}」`);
      }

      if (values.size > 0) {
        logCommand(`已收集 ${values.size} 个输入参数`);
      }

      for (let i = 0; i < resolvedCmds.length; i++) {
        const cmd = resolvedCmds[i];
        logCommand(`发送命令 [${i + 1}/${resolvedCmds.length}]`);
        terminal.sendText(cmd);

        if (isSshCommand(cmd) && i + 1 < resolvedCmds.length) {
          const configuredDelay = vscode.workspace
            .getConfiguration('terminalToolkit')
            .get<number>('sshPasswordDelay', 2000);
          const sshPasswordDelay = Number.isFinite(configuredDelay)
            ? Math.max(0, configuredDelay)
            : 2000;
          logCommand(`检测到 SSH 命令，等待 ${sshPasswordDelay}ms 后发送下一行`);
          await delay(sshPasswordDelay);
        }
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

  const configChangeDisposable = vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('terminalToolkit.configFile')) {
      commandsProvider.reconfigure();
    }
  });
  const workspaceChangeDisposable = vscode.workspace.onDidChangeWorkspaceFolders(() => {
    commandsProvider.reconfigure();
  });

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
    commandsProvider,
    treeView,
    runCommandDisposable,
    refreshDisposable,
    openConfigDisposable,
    configChangeDisposable,
    workspaceChangeDisposable,
    ...slotDisposables
  );
}

export function deactivate() {
  console.log('Terminal Toolkit 插件已停用');
}
