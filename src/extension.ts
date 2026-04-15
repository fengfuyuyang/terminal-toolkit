import * as vscode from 'vscode';
import { CommandsProvider, CommandConfig, normalizeCommands, extractCommandOptions, getSlotKeybindingLabel } from './commandsProvider';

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
 *
 * ─────────────────────────────────────────────────────────────
 * SSH 自动密码填充（无需用户手动输入）：
 *   在命令列表中，将 ssh 命令和密码分两行配置即可：
 *
 *   "SSH登录服务器": [
 *     "ssh root@192.168.1.100",
 *     "mypassword123"
 *   ]
 *
 *   插件检测到第一行为 ssh 命令时，会自动等待终端出现密码提示，
 *   然后将第二行内容作为密码自动发送。
 *   等待时间可通过设置 terminalCommands.sshPasswordDelay（毫秒）调整，默认 2000ms。
 * ─────────────────────────────────────────────────────────────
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

/**
 * 判断命令是否为 SSH 命令（需要等待密码提示）
 * 匹配 ssh [options] [user@]host 形式，排除 sshpass
 */
function isSshCommand(cmd: string): boolean {
  const trimmed = cmd.trim();
  if (/^sshpass\b/.test(trimmed)) {
    return false;
  }
  return /^ssh\s+/.test(trimmed);
}

/**
 * 延迟指定毫秒
 */
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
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

      // 提取命令选项（newTerminal、terminalName）
      const opts = extractCommandOptions(commandConfig);

      let terminal: vscode.Terminal;
      if (opts.newTerminal) {
        // 新开一个终端
        const termName = opts.terminalName || 'Terminal Commands';
        terminal = vscode.window.createTerminal(termName);
      } else {
        // 复用当前活动终端，没有则创建
        terminal = vscode.window.activeTerminal
          ?? vscode.window.createTerminal('Terminal Commands');
      }
      terminal.show(true);

      // 逐条发送命令
      // 若当前命令是 SSH 命令，且后面还有命令（如密码），则延迟发送后续命令
      // 等待终端出现密码提示后再自动填充
      for (let i = 0; i < resolvedCmds.length; i++) {
        const cmd = resolvedCmds[i];
        terminal.sendText(cmd);

        // 如果当前是 SSH 命令，且后面还有内容（密码行），延迟等待密码提示
        if (isSshCommand(cmd) && i + 1 < resolvedCmds.length) {
          // 获取配置的延迟时间，默认 2000ms
          const sshPasswordDelay = vscode.workspace
            .getConfiguration('terminalCommands')
            .get<number>('sshPasswordDelay', 2000);
          await delay(sshPasswordDelay);
        }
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

  // 注册：快捷键槽位命令（slot 1-9）
  // 用户在配置文件中通过 "slot": N 将命令绑定到对应槽位
  // 默认快捷键为 Ctrl+Shift+N（Mac: Cmd+Shift+N），可在 VSCode 键盘快捷键中自定义
  const slotDisposables = Array.from({ length: 9 }, (_, i) => {
    const slotNum = i + 1;
    return vscode.commands.registerCommand(
      `terminalCommands.runSlot${slotNum}`,
      async () => {
        const slotConfig = commandsProvider.getSlotCommand(slotNum);
        if (!slotConfig) {
          vscode.window.showWarningMessage(
            `快捷键槽位 ${slotNum}（${getSlotKeybindingLabel(slotNum)}）未绑定任何命令。\n` +
            `请在配置文件中为命令添加 "slot": ${slotNum} 字段。`
          );
          return;
        }
        // 复用 runCommand 逻辑
        await vscode.commands.executeCommand('terminalCommands.runCommand', slotConfig);
      }
    );
  });

  context.subscriptions.push(
    treeView,
    runCommandDisposable,
    refreshDisposable,
    openConfigDisposable,
    ...slotDisposables
  );
}

export function deactivate() {
  console.log('Terminal Commands 插件已停用');
}
