import * as vscode from 'vscode';
import { CommandsProvider, CommandConfig, normalizeCommands } from './commandsProvider';

/**
 * 解析命令中的占位符，依次弹出输入框让用户填写
 * 支持语法：
 *   ${input:变量名}              - 弹出输入框，无默认值
 *   ${input:变量名:默认值}        - 弹出输入框，带默认值
 *   ${input:密码}                - 变量名含"密码"/"password"/"pwd"时自动隐藏输入内容
 *
 * 示例命令：
 *   "git checkout -b ${input:分支名}"
 *   "sshpass -p '${input:密码}' ssh root@192.168.1.100"
 *   "git commit -m '${input:提交信息}'"
 */
async function resolveInputPlaceholders(text: string): Promise<string | undefined> {
  const placeholderRegex = /\$\{input:([^}:]+)(?::([^}]*))?\}/g;

  // 收集所有唯一占位符（保持顺序，同名只问一次）
  const seen = new Map<string, string>(); // name -> defaultValue
  const order: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = placeholderRegex.exec(text)) !== null) {
    const name = match[1];
    const defaultVal = match[2] ?? '';
    if (!seen.has(name)) {
      seen.set(name, defaultVal);
      order.push(name);
    }
  }

  if (order.length === 0) {
    return text;
  }

  const values = new Map<string, string>();
  for (const name of order) {
    const defaultVal = seen.get(name) ?? '';
    // 变量名含"密码"/"password"/"pwd"时自动使用密码模式（隐藏输入）
    const isPassword = /密码|password|passwd|pwd/i.test(name);
    const value = await vscode.window.showInputBox({
      title: `输入参数：${name}`,
      prompt: `请输入 "${name}" 的值`,
      value: isPassword ? '' : defaultVal,
      placeHolder: isPassword ? '（输入内容将被隐藏）' : (defaultVal || name),
      ignoreFocusOut: true,
      password: isPassword
    });

    if (value === undefined) {
      return undefined; // 用户按 Esc 取消
    }
    values.set(name, value);
  }

  const result = text.replace(
    /\$\{input:([^}:]+)(?::([^}]*))?\}/g,
    (_full, name) => values.get(name) ?? ''
  );

  return result;
}

/**
 * 收集多条命令中所有唯一占位符，统一弹出输入框，
 * 然后将所有命令中的占位符替换为用户输入的值。
 * 返回替换后的命令数组，用户取消则返回 undefined。
 */
async function resolveAllCommands(cmds: string[]): Promise<string[] | undefined> {
  const placeholderRegex = /\$\{input:([^}:]+)(?::([^}]*))?\}/g;

  // 收集所有命令中的唯一占位符（保持首次出现顺序）
  const seen = new Map<string, string>(); // name -> defaultValue
  const order: string[] = [];

  for (const cmd of cmds) {
    placeholderRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = placeholderRegex.exec(cmd)) !== null) {
      const name = match[1];
      const defaultVal = match[2] ?? '';
      if (!seen.has(name)) {
        seen.set(name, defaultVal);
        order.push(name);
      }
    }
  }

  // 依次弹出输入框
  const values = new Map<string, string>();
  for (const name of order) {
    const defaultVal = seen.get(name) ?? '';
    const isPassword = /密码|password|passwd|pwd/i.test(name);
    const value = await vscode.window.showInputBox({
      title: `输入参数：${name}`,
      prompt: `请输入 "${name}" 的值`,
      value: isPassword ? '' : defaultVal,
      placeHolder: isPassword ? '（输入内容将被隐藏）' : (defaultVal || name),
      ignoreFocusOut: true,
      password: isPassword
    });

    if (value === undefined) {
      return undefined;
    }
    values.set(name, value);
  }

  // 替换所有命令中的占位符
  return cmds.map(cmd =>
    cmd.replace(
      /\$\{input:([^}:]+)(?::([^}]*))?\}/g,
      (_full, name) => values.get(name) ?? ''
    )
  );
}

export function activate(context: vscode.ExtensionContext) {
  console.log('Terminal Commands 插件已激活');

  const commandsProvider = new CommandsProvider(context);

  const treeView = vscode.window.createTreeView('terminalCommandsView', {
    treeDataProvider: commandsProvider,
    showCollapseAll: false
  });

  // 注册：发送命令到终端（支持多条命令顺序执行 + 占位符输入）
  const runCommandDisposable = vscode.commands.registerCommand(
    'terminalCommands.runCommand',
    async (commandConfig: CommandConfig) => {
      if (!commandConfig || (typeof commandConfig === 'string' && commandConfig.trim() === '')) {
        return;
      }

      const cmds = normalizeCommands(commandConfig);
      if (cmds.length === 0) {
        return;
      }

      // 统一收集所有命令的占位符，一次性弹出输入框
      const resolvedCmds = await resolveAllCommands(cmds);
      if (resolvedCmds === undefined) {
        return; // 用户取消
      }

      // 获取当前活动终端，没有则创建新终端
      let terminal = vscode.window.activeTerminal;
      if (!terminal) {
        terminal = vscode.window.createTerminal('Terminal Commands');
      }
      terminal.show(true);

      // 逐条发送命令，模拟用户手动逐行输入
      // 不使用 && 拼接，避免 shell 切换（su/ssh/bash 等）导致后续命令无法执行
      for (const cmd of resolvedCmds) {
        terminal.sendText(cmd);
      }
    }
  );

  // 注册：刷新命令列表
  const refreshDisposable = vscode.commands.registerCommand(
    'terminalCommands.refreshCommands',
    () => {
      commandsProvider.refresh();
      vscode.window.showInformationMessage('命令列表已刷新');
    }
  );

  // 注册：打开配置文件
  const openConfigDisposable = vscode.commands.registerCommand(
    'terminalCommands.openConfig',
    () => {
      commandsProvider.openConfigFile();
    }
  );

  context.subscriptions.push(
    treeView,
    runCommandDisposable,
    refreshDisposable,
    openConfigDisposable
  );
}

export function deactivate() {
  console.log('Terminal Commands 插件已停用');
}
