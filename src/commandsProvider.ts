import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

/**
 * 对象格式的命令配置，支持额外选项
 */
export interface CommandConfigObject {
  /** 命令内容，单条字符串或多条字符串数组 */
  command: string | string[];
  /** 是否在新终端中执行，默认 false */
  newTerminal?: boolean;
  /** 新终端的名称，仅 newTerminal=true 时有效 */
  terminalName?: string;
  /**
   * 新建终端后等待多少毫秒再执行命令（仅 newTerminal=true 时有效）。
   * 适用于终端启动时会自动激活 Python 虚拟环境或执行其他初始化脚本的场景，
   * 确保环境就绪后再发送命令。例如设为 3000 表示等待 3 秒。
   * 默认不设置（不等待）。
   */
  newTerminalDelay?: number;
  /**
   * 绑定快捷键槽位（1-9）
   * 槽位对应默认快捷键：Ctrl+Shift+1 ~ Ctrl+Shift+9（Mac: Cmd+Shift+1 ~ Cmd+Shift+9）
   * 可在 VSCode 键盘快捷键设置中自定义（搜索 terminalToolkit.runSlot）
   */
  slot?: number;
}

/**
 * 命令配置项类型
 * - string：单条命令
 * - string[]：多条命令，按顺序逐条发送到终端
 * - CommandConfigObject：带选项的命令配置（支持 newTerminal 等）
 *
 * 示例：
 *   "列出文件": "ls -la"
 *   "提交代码": ["git add .", "git commit -m 'msg'", "git push"]
 *   "SSH登录": { "command": ["ssh root@host", "${input:密码}"], "newTerminal": true, "terminalName": "SSH-服务器" }
 */
export type CommandConfig = string | string[] | CommandConfigObject;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeCommandValue(value: unknown): string | string[] | undefined {
  if (typeof value === 'string') {
    return value.trim() ? value : undefined;
  }
  if (!Array.isArray(value) || !value.every(command => typeof command === 'string')) {
    return undefined;
  }
  const commands = value.filter(command => command.trim() !== '');
  return commands.length > 0 ? commands : undefined;
}

function parseCommandConfig(value: unknown): CommandConfig | undefined {
  const normalized = normalizeCommandValue(value);
  if (normalized !== undefined) {
    return normalized;
  }
  if (!isRecord(value)) {
    return undefined;
  }

  const command = normalizeCommandValue(value.command);
  if (command === undefined) {
    return undefined;
  }

  const config: CommandConfigObject = { command };
  if (typeof value.newTerminal === 'boolean') {
    config.newTerminal = value.newTerminal;
  }
  if (typeof value.terminalName === 'string' && value.terminalName.trim()) {
    config.terminalName = value.terminalName;
  }
  if (
    typeof value.newTerminalDelay === 'number' &&
    Number.isFinite(value.newTerminalDelay) &&
    value.newTerminalDelay >= 0
  ) {
    config.newTerminalDelay = value.newTerminalDelay;
  }
  if (
    typeof value.slot === 'number' &&
    Number.isInteger(value.slot) &&
    value.slot >= 1 &&
    value.slot <= 9
  ) {
    config.slot = value.slot;
  }
  return config;
}

/**
 * 将 CommandConfig 规范化为字符串数组（仅命令内容）
 */
export function normalizeCommands(config: CommandConfig): string[] {
  if (typeof config === 'string') {
    return [config];
  }
  if (Array.isArray(config)) {
    return config.filter(c => typeof c === 'string' && c.trim() !== '');
  }
  if (!config || typeof config !== 'object') {
    return [];
  }
  const cmd = config.command;
  if (typeof cmd === 'string') {
    return cmd.trim() ? [cmd] : [];
  }
  return Array.isArray(cmd)
    ? cmd.filter(c => typeof c === 'string' && c.trim() !== '')
    : [];
}

/**
 * 从 CommandConfig 中提取选项
 */
export function extractCommandOptions(config: CommandConfig): {
  newTerminal: boolean;
  terminalName?: string;
  newTerminalDelay?: number;
  slot?: number;
} {
  if (typeof config === 'string' || Array.isArray(config)) {
    return { newTerminal: false };
  }
  return {
    newTerminal: config.newTerminal === true,
    terminalName: config.terminalName,
    newTerminalDelay: config.newTerminalDelay,
    slot: config.slot
  };
}

/**
 * 获取槽位对应的快捷键显示文本
 */
export function getSlotKeybindingLabel(slot: number): string {
  const isMac = process.platform === 'darwin';
  const modifier = isMac ? '⌘⇧' : 'Ctrl+Shift+';
  return `${modifier}${slot}`;
}

/**
 * 命令条目，表示树视图中的一个节点
 */
export class CommandItem extends vscode.TreeItem {
  public readonly commandConfig: CommandConfig;

  constructor(
    public readonly label: string,
    commandConfig: CommandConfig,
    public readonly collapsibleState: vscode.TreeItemCollapsibleState = vscode.TreeItemCollapsibleState.None
  ) {
    super(label, collapsibleState);
    this.commandConfig = commandConfig;

    const cmds = normalizeCommands(commandConfig);
    const opts = extractCommandOptions(commandConfig);
    const isMulti = cmds.length > 1;
    const preview = cmds[0] ?? '';
    const hasInput = cmds.some(c => /\$\{input:/.test(c));
    const isNewTerminal = opts.newTerminal;

    const slot = opts.slot;
    const hasSlot = typeof slot === 'number' && slot >= 1 && slot <= 9;

    // 图标：新终端优先显示特殊图标
    if (isNewTerminal) {
      this.iconPath = new vscode.ThemeIcon('terminal-new');
    } else if (hasSlot) {
      this.iconPath = new vscode.ThemeIcon('keyboard');
    } else if (isMulti) {
      this.iconPath = new vscode.ThemeIcon('list-ordered');
    } else if (hasInput) {
      this.iconPath = new vscode.ThemeIcon('edit');
    } else {
      this.iconPath = new vscode.ThemeIcon('terminal-bash');
    }

    // tooltip
    const newTerminalHint = isNewTerminal
      ? `\n🖥️ 将在新终端${opts.terminalName ? `「${opts.terminalName}」` : ''}中执行`
      : '';
    const slotHint = hasSlot
      ? `\n⌨️ 快捷键：${getSlotKeybindingLabel(slot!)}（槽位 ${slot}）`
      : '';
    if (isMulti) {
      this.tooltip = `点击依次执行 ${cmds.length} 条命令:${newTerminalHint}${slotHint}\n${cmds.map((c, i) => `${i + 1}. ${c}`).join('\n')}`;
    } else {
      this.tooltip = hasInput
        ? `点击发送到终端（需要输入参数）:${newTerminalHint}${slotHint}\n${preview}`
        : `点击发送到终端:${newTerminalHint}${slotHint}\n${preview}`;
    }

    // description 显示第一条命令预览，新终端加标记
    const desc = preview.length > 50 ? preview.substring(0, 50) + '...' : preview;
    const newTerminalTag = isNewTerminal ? '[新终端] ' : '';
    const slotTag = hasSlot ? `[⌨${slot}] ` : '';
    this.description = isMulti
      ? `${newTerminalTag}${slotTag}[${cmds.length}条] ${desc}`
      : `${newTerminalTag}${slotTag}${desc}`;

    this.command = {
      command: 'terminalToolkit.runCommand',
      title: '发送命令到终端',
      arguments: [commandConfig]
    };
    this.contextValue = 'commandItem';
  }
}

/**
 * 命令列表树视图数据提供者
 */
export class CommandsProvider implements vscode.TreeDataProvider<CommandItem> {
  private _onDidChangeTreeData: vscode.EventEmitter<CommandItem | undefined | null | void> =
    new vscode.EventEmitter<CommandItem | undefined | null | void>();

  readonly onDidChangeTreeData: vscode.Event<CommandItem | undefined | null | void> =
    this._onDidChangeTreeData.event;

  private commands: Record<string, CommandConfig> = {};
  private configWatcher: vscode.FileSystemWatcher | undefined;
  private watcherSubscriptions: vscode.Disposable[] = [];

  constructor() {
    this.reconfigure();
  }

  /**
   * 刷新树视图
   */
  refresh(): void {
    this.loadCommands();
    this._onDidChangeTreeData.fire();
  }

  reconfigure(): void {
    this.disposeWatcher();
    this.loadCommands();
    this.setupFileWatcher();
    this._onDidChangeTreeData.fire();
  }

  /**
   * 根据槽位编号（1-9）查找绑定的命令配置
   * 返回 undefined 表示该槽位未绑定任何命令
   */
  getSlotCommand(slot: number): CommandConfig | undefined {
    for (const config of Object.values(this.commands)) {
      if (
        typeof config === 'object' &&
        !Array.isArray(config) &&
        (config as CommandConfigObject).slot === slot
      ) {
        return config;
      }
    }
    return undefined;
  }

  /**
   * 反查某条命令配置对应的别名（用于日志）。
   * 比较使用引用相等：因为 VSCode 把同一个 config 对象通过 arguments 透传，
   * 所以引用比较即可命中。
   */
  findAliasFor(config: CommandConfig): string | undefined {
    for (const [alias, c] of Object.entries(this.commands)) {
      if (c === config) { return alias; }
    }
    return undefined;
  }

  /**
   * 获取配置文件路径
   */
  getConfigFilePath(): string | undefined {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    const workspacePath = workspaceFolders?.[0]?.uri.fsPath;
    const configuredPath = vscode.workspace
      .getConfiguration('terminalToolkit')
      .get<string>('configFile')
      ?.trim();

    if (configuredPath) {
      if (configuredPath.startsWith('file://')) {
        return vscode.Uri.parse(configuredPath).fsPath;
      }
      return path.resolve(workspacePath ?? process.cwd(), configuredPath);
    }

    return workspacePath
      ? path.join(workspacePath, '.vscode', 'terminal-toolkit.json')
      : undefined;
  }

  /**
   * 打开配置文件（不存在则创建默认配置）
   */
  async openConfigFile(): Promise<void> {
    const configPath = this.getConfigFilePath();
    if (!configPath) {
      vscode.window.showErrorMessage('未找到工作区，请先打开一个文件夹或在设置中指定配置文件路径。');
      return;
    }

    if (!fs.existsSync(configPath)) {
      const dir = path.dirname(configPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const defaultConfig: Record<string, CommandConfig> = {
        "查看Git状态": "git status",
        "Git日志": "git log --oneline -10",
        "启动开发服务器": {
          "command": "npm run dev",
          "slot": 1
        },
        "运行测试": {
          "command": "npm test",
          "slot": 2
        },
        "切换Git分支": "git checkout ${input:分支名}",
        "新建Git分支": "git checkout -b ${input:新分支名}",
        "SSH连接": {
          "command": [
            "ssh ${input:用户名:root}@${input:主机地址}",
            "${input:SSH密码}"
          ],
          "newTerminal": true,
          "terminalName": "SSH-服务器"
        },
        "提交代码": {
          "command": [
            "git add .",
            "git commit -m '${input:提交信息}'",
            "git push"
          ],
          "slot": 3
        }
      };
      fs.writeFileSync(configPath, JSON.stringify(defaultConfig, null, 2), 'utf-8');
      vscode.window.showInformationMessage(`已创建默认配置文件: ${configPath}`);
    }

    const doc = await vscode.workspace.openTextDocument(configPath);
    await vscode.window.showTextDocument(doc);
  }

  /**
   * 从配置文件加载命令
   */
  private loadCommands(): void {
    const configPath = this.getConfigFilePath();
    if (!configPath) {
      this.commands = {};
      return;
    }

    if (!fs.existsSync(configPath)) {
      this.commands = {};
      return;
    }

    try {
      const content = fs.readFileSync(configPath, 'utf-8');
      const parsed = JSON.parse(content);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const commands: Record<string, CommandConfig> = {};
        let invalidCount = 0;
        const slots = new Set<number>();
        let duplicateSlots = 0;

        for (const [alias, value] of Object.entries(parsed as Record<string, unknown>)) {
          const command = parseCommandConfig(value);
          if (!alias.trim() || !command) {
            invalidCount += 1;
            continue;
          }
          const slot = extractCommandOptions(command).slot;
          if (slot !== undefined) {
            if (slots.has(slot)) {
              duplicateSlots += 1;
            } else {
              slots.add(slot);
            }
          }
          commands[alias] = command;
        }
        this.commands = commands;

        if (invalidCount > 0) {
          vscode.window.showWarningMessage(
            `Terminal Toolkit: 已忽略 ${invalidCount} 个无效命令配置，请检查 JSON 中的命令内容。`
          );
        }
        if (duplicateSlots > 0) {
          vscode.window.showWarningMessage(
            `Terminal Toolkit: 有 ${duplicateSlots} 个快捷键槽位重复绑定，重复槽位只会运行列表中的第一条命令。`
          );
        }
      } else {
        vscode.window.showErrorMessage('配置文件格式错误：应为 { "命令别名": "命令" 或 ["命令1","命令2"] } 格式的JSON对象。');
        this.commands = {};
      }
    } catch (err) {
      vscode.window.showErrorMessage(`读取配置文件失败: ${err instanceof Error ? err.message : String(err)}`);
      this.commands = {};
    }
  }

  /**
   * 设置文件监听器，配置文件变更时自动刷新。
   * 使用 RelativePattern 监听已解析的实际配置路径（含自定义 configFile 的情况），
   * 而不是写死的 `**\/.vscode/terminal-toolkit.json` 模式。
   */
  private setupFileWatcher(): void {
    const configPath = this.getConfigFilePath();
    if (!configPath) { return; }

    const dir = path.dirname(configPath);
    const file = path.basename(configPath);
    const pattern = new vscode.RelativePattern(vscode.Uri.file(dir), file);
    this.configWatcher = vscode.workspace.createFileSystemWatcher(pattern);

    this.watcherSubscriptions.push(this.configWatcher.onDidChange(() => {
      this.refresh();
    }));

    this.watcherSubscriptions.push(this.configWatcher.onDidCreate(() => {
      this.refresh();
    }));

    this.watcherSubscriptions.push(this.configWatcher.onDidDelete(() => {
      this.refresh();
    }));
  }

  /**
   * 实现 TreeDataProvider 接口
   */
  getTreeItem(element: CommandItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: CommandItem): Thenable<CommandItem[]> {
    if (element) {
      return Promise.resolve([]);
    }

    const entries = Object.entries(this.commands);
    if (entries.length === 0) {
      const hint = new CommandItem(
        '暂无预设命令',
        '',
        vscode.TreeItemCollapsibleState.None
      );
      hint.iconPath = new vscode.ThemeIcon('info');
      hint.tooltip = '点击右上角齿轮图标打开配置文件，添加预设命令';
      hint.command = {
        command: 'terminalToolkit.openConfig',
        title: '打开配置文件',
        arguments: []
      };
      return Promise.resolve([hint]);
    }

    const items = entries.map(([alias, config]) => new CommandItem(alias, config));
    return Promise.resolve(items);
  }

  /**
   * 销毁资源
   */
  dispose(): void {
    this.disposeWatcher();
    this._onDidChangeTreeData.dispose();
  }

  private disposeWatcher(): void {
    this.watcherSubscriptions.forEach(subscription => subscription.dispose());
    this.watcherSubscriptions = [];
    this.configWatcher?.dispose();
    this.configWatcher = undefined;
  }
}
