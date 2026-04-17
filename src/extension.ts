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

/**
 * 管理所有终端的保活定时器
 * key: terminal 对象，value: { timer, intervalSec }
 */
const keepAliveTimers = new Map<vscode.Terminal, { timer: ReturnType<typeof setInterval>; intervalSec: number }>();

/** 状态栏条目（模块级，activate 时初始化） */
let keepAliveStatusBar: vscode.StatusBarItem | undefined;

/** Output Channel，用于记录保活信号日志（模块级，activate 时初始化） */
let keepAliveOutputChannel: vscode.OutputChannel | undefined;

/**
 * 格式化当前时间为 HH:MM:SS
 */
function formatTime(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

/**
 * 刷新状态栏显示：根据当前活动终端是否有保活来更新
 */
function refreshKeepAliveStatusBar(): void {
  if (!keepAliveStatusBar) { return; }
  const active = vscode.window.activeTerminal;
  if (active && keepAliveTimers.has(active)) {
    const { intervalSec } = keepAliveTimers.get(active)!;
    keepAliveStatusBar.text = `$(pulse) 保活中 ${intervalSec}s`;
    keepAliveStatusBar.tooltip = `终端「${active.name}」保活运行中，每 ${intervalSec} 秒发送一次信号\n点击停止保活`;
    keepAliveStatusBar.command = 'terminalCommands.stopKeepAlive';
    keepAliveStatusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    keepAliveStatusBar.show();
  } else {
    keepAliveStatusBar.hide();
  }
}

/**
 * 为指定终端启动保活定时器
 * 每隔 intervalSec 秒向终端发送一个空字符串（不执行任何命令，仅触发输入防止超时）
 */
function startKeepAlive(terminal: vscode.Terminal, intervalSec: number): void {
  stopKeepAlive(terminal); // 避免重复启动，先清除旧定时器
  keepAliveOutputChannel?.appendLine(
    `[${formatTime()}] 启动保活：终端「${terminal.name}」，间隔 ${intervalSec} 秒`
  );
  const timer = setInterval(() => {
    // 发送空字符串：不会执行任何命令，但可刷新 SSH 连接的活跃状态
    terminal.sendText('', false);
    keepAliveOutputChannel?.appendLine(
      `[${formatTime()}] 保活信号已发送 → 终端「${terminal.name}」`
    );
  }, intervalSec * 1000);
  keepAliveTimers.set(terminal, { timer, intervalSec });
  refreshKeepAliveStatusBar();
}

/**
 * 停止指定终端的保活定时器
 */
function stopKeepAlive(terminal: vscode.Terminal): void {
  const entry = keepAliveTimers.get(terminal);
  if (entry !== undefined) {
    clearInterval(entry.timer);
    keepAliveTimers.delete(terminal);
    keepAliveOutputChannel?.appendLine(
      `[${formatTime()}] 停止保活：终端「${terminal.name}」`
    );
    refreshKeepAliveStatusBar();
  }
}

export function activate(context: vscode.ExtensionContext) {
  console.log('Terminal Commands 插件已激活');

  const commandsProvider = new CommandsProvider(context);

  // 初始化 Output Channel（用于记录保活信号日志）
  keepAliveOutputChannel = vscode.window.createOutputChannel('Terminal Commands 保活日志');
  context.subscriptions.push(keepAliveOutputChannel);

  // 初始化状态栏条目（右下角显示保活状态）
  keepAliveStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  context.subscriptions.push(keepAliveStatusBar);

  // 监听终端关闭事件，自动清理保活定时器并刷新状态栏
  context.subscriptions.push(
    vscode.window.onDidCloseTerminal(terminal => {
      stopKeepAlive(terminal);
    })
  );

  // 监听活动终端切换事件，刷新状态栏
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTerminal(() => {
      refreshKeepAliveStatusBar();
    })
  );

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
        terminal.show(true);

        // 新建终端时，若命令配置了 newTerminalDelay，则等待指定时间后再执行命令
        // 适用于终端启动时会自动激活 Python 虚拟环境或执行其他初始化脚本的场景
        if (opts.newTerminalDelay && opts.newTerminalDelay > 0) {
          await delay(opts.newTerminalDelay);
        }
      } else {
        // 复用当前活动终端，没有则创建
        terminal = vscode.window.activeTerminal
          ?? vscode.window.createTerminal('Terminal Commands');
        terminal.show(true);
      }

      // 启动保活定时器（配置了 keepAlive 时，新建终端或复用终端均支持）
      if (opts.keepAlive && opts.keepAlive > 0) {
        startKeepAlive(terminal, opts.keepAlive);
      }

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

  // 注册：手动为当前活动终端启动保活
  const startKeepAliveDisposable = vscode.commands.registerCommand(
    'terminalCommands.startKeepAlive',
    async () => {
      const active = vscode.window.activeTerminal;
      if (!active) {
        vscode.window.showWarningMessage('没有活动的终端，请先打开或切换到需要保活的终端。');
        return;
      }

      // 若该终端已有保活运行，先提示当前状态并询问是否重新设置
      const existing = keepAliveTimers.get(active);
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
        } else if (choice === '重新设置间隔') {
          // 继续往下弹输入框
        } else {
          return; // 用户关闭提示，不做任何操作
        }
        // 若选择"停止保活"则直接返回，不再弹输入框
        if (choice === '停止保活') { return; }
      }

      // 弹出输入框让用户填写保活间隔
      const input = await vscode.window.showInputBox({
        title: '启动终端保活',
        prompt: `为终端「${active.name}」设置保活间隔（秒）`,
        value: String(existing?.intervalSec ?? 60),
        placeHolder: '例如：60（每 60 秒发送一次保活信号）',
        ignoreFocusOut: true,
        validateInput: v => {
          const n = Number(v);
          if (!v || isNaN(n) || n <= 0) {
            return '请输入大于 0 的整数秒数';
          }
          return undefined;
        }
      });
      if (input === undefined) {
        return; // 用户取消
      }
      const intervalSec = Math.max(1, Math.floor(Number(input)));
      startKeepAlive(active, intervalSec);
      vscode.window.showInformationMessage(
        `已为终端「${active.name}」启动保活，每 ${intervalSec} 秒发送一次保活信号。`
      );
    }
  );

  // 注册：停止指定终端的保活（手动停止当前活动终端的保活）
  const stopKeepAliveDisposable = vscode.commands.registerCommand(
    'terminalCommands.stopKeepAlive',
    () => {
      const active = vscode.window.activeTerminal;
      if (!active) {
        vscode.window.showWarningMessage('没有活动的终端。');
        return;
      }
      if (keepAliveTimers.has(active)) {
        stopKeepAlive(active);
        vscode.window.showInformationMessage(`已停止终端「${active.name}」的保活。`);
      } else {
        vscode.window.showInformationMessage(`终端「${active.name}」没有运行中的保活。`);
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
    startKeepAliveDisposable,
    stopKeepAliveDisposable,
    refreshDisposable,
    openConfigDisposable,
    ...slotDisposables
  );
}

export function deactivate() {
  console.log('Terminal Commands 插件已停用');
}
