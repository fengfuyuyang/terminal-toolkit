# Terminal Toolkit

一个 VSCode 插件，让你在侧边栏管理并一键发送预设命令到终端，支持动态参数输入、多命令顺序执行、SSH 自动密码填充、新开终端执行、**新建终端延迟等待**、**终端保活（信号可配置）**和**键盘快捷键**。

## 功能特性

- 📋 在活动栏侧边栏显示所有预设命令列表
- ⚡ 点击命令即可发送到当前活动终端
- ⌨️ 支持为命令绑定**快捷键槽位**（`Ctrl+Shift+1` ~ `Ctrl+Shift+9`），无需点击即可执行
- ✏️ 支持 `${input:变量名}` 占位符，点击时弹出输入框
- 🔒 变量名含"密码"/"password"/"pwd"时自动隐藏输入内容
- 📋 支持多条命令顺序执行（逐条发送到终端，支持 shell 切换、用户切换等场景）
- 🔑 SSH 命令后跟密码行，自动等待密码提示并填充（无需手动输入）
- 🖥️ 支持指定命令在**新终端**中执行，并可自定义终端名称
- ⏳ 支持新建终端后**延迟等待**再执行命令，解决 Python 虚拟环境等自动激活场景
- 💓 支持**终端保活**，定期发送心跳防止 SSH 等连接因无操作超时断开
- 📄 通过 JSON 文件灵活配置命令
- 🔄 配置文件修改后自动刷新列表
- ➕ 支持自定义配置文件路径

## 安装方式

在 VSCode 中：`Extensions` → `...` → `Install from VSIX...` → 选择 `terminal-toolkit-1.0.0.vsix`

## 配置文件格式

插件默认读取工作区根目录下的 `.vscode/terminal-toolkit.json`。

### 普通命令（字符串）

```json
{
  "列出文件": "ls -la",
  "查看Git状态": "git status",
  "清屏": "clear"
}
```

### 带输入参数的命令

使用 `${input:变量名}` 或 `${input:变量名:默认值}` 占位符，点击命令时会依次弹出输入框：

```json
{
  "切换Git分支": "git checkout ${input:分支名}",
  "新建Git分支": "git checkout -b ${input:新分支名}",
  "Docker运行": "docker run -p ${input:本地端口:8080}:80 ${input:镜像名}"
}
```

- `${input:变量名}` — 弹出输入框，无默认值
- `${input:变量名:默认值}` — 弹出输入框，预填默认值
- 同名变量只询问一次，自动复用
- 变量名含"密码"/"password"/"pwd"时输入内容自动隐藏

### 多条命令顺序执行（数组）

值为字符串数组时，插件会**逐条将命令发送到终端**，完全模拟用户手动逐行输入的行为，支持 `su`、`ssh`、`bash` 等 shell 切换场景：

```json
{
  "拉取并重启服务": [
    "git pull",
    "npm install",
    "npm run build",
    "pm2 restart all"
  ],
  "提交代码": [
    "git add .",
    "git commit -m '${input:提交信息}'",
    "git push"
  ]
}
```

> 多条命令中同样支持 `${input:...}` 占位符，所有命令的参数会在执行前统一收集。

### SSH 自动密码填充（无需手动输入）

将 `ssh` 命令和密码**分两行**配置，插件会在发送 ssh 命令后自动等待密码提示，然后自动发送密码，**全程无需用户操作**：

```json
{
  "SSH登录服务器": [
    "ssh root@192.168.1.100",
    "your_password_here"
  ]
}
```

> **原理**：插件检测到第一行为 `ssh` 命令时，自动延迟等待终端出现密码提示，再发送下一行内容作为密码。
>
> 等待时间默认 **2000ms**，网络较慢时可在设置中调大 `terminalToolkit.sshPasswordDelay`。

也可以结合 `newTerminal` 在新终端中执行（见下节）：

```json
{
  "SSH登录服务器": {
    "command": [
      "ssh root@192.168.1.100",
      "your_password_here"
    ],
    "newTerminal": true,
    "terminalName": "SSH-服务器"
  }
}
```

### 绑定键盘快捷键（slot 字段）

使用**对象格式**配置命令，设置 `slot` 字段（1-9）将命令绑定到对应快捷键槽位。绑定后无需点击侧边栏，直接按快捷键即可执行：

```json
{
  "启动开发服务器": {
    "command": "npm run dev",
    "slot": 1
  },
  "运行测试": {
    "command": "npm test",
    "slot": 2
  },
  "提交代码": {
    "command": ["git add .", "git commit -m '${input:提交信息}'", "git push"],
    "slot": 3
  }
}
```

**默认快捷键映射：**

| 槽位 | Windows / Linux | macOS |
|------|----------------|-------|
| slot: 1 | `Ctrl+Shift+1` | `Cmd+Shift+1` |
| slot: 2 | `Ctrl+Shift+2` | `Cmd+Shift+2` |
| slot: 3 | `Ctrl+Shift+3` | `Cmd+Shift+3` |
| slot: 4 | `Ctrl+Shift+4` | `Cmd+Shift+4` |
| slot: 5 | `Ctrl+Shift+5` | `Cmd+Shift+5` |
| slot: 6 | `Ctrl+Shift+6` | `Cmd+Shift+6` |
| slot: 7 | `Ctrl+Shift+7` | `Cmd+Shift+7` |
| slot: 8 | `Ctrl+Shift+8` | `Cmd+Shift+8` |
| slot: 9 | `Ctrl+Shift+9` | `Cmd+Shift+9` |

> **自定义快捷键**：在 VSCode 键盘快捷键设置（`Ctrl+K Ctrl+S`）中搜索 `terminalToolkit.runSlot`，可为每个槽位重新绑定任意快捷键。

> **注意**：每个槽位只能绑定一个命令。若某槽位未绑定命令，按下快捷键时会弹出提示。

绑定了槽位的命令在侧边栏中会显示 ⌨️ 键盘图标，并在 tooltip 中显示对应快捷键。

### 在新终端中执行（对象格式）

使用**对象格式**配置命令，设置 `newTerminal: true`，每次点击都会**新开一个终端**执行，适合 SSH 连接、长期运行的服务等场景：

```json
{
  "SSH登录服务器": {
    "command": ["ssh root@192.168.1.100", "your_password_here"],
    "newTerminal": true,
    "terminalName": "SSH-服务器"
  },
  "启动前端服务": {
    "command": "npm run dev",
    "newTerminal": true,
    "terminalName": "前端Dev"
  },
  "启动后端服务": {
    "command": ["cd backend", "npm start"],
    "newTerminal": true,
    "terminalName": "后端API"
  }
}
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `command` | `string \| string[]` | ✅ | 命令内容，单条字符串或多条字符串数组 |
| `newTerminal` | `boolean` | ❌ | `true` 时每次点击新开一个终端，默认 `false` |
| `terminalName` | `string` | ❌ | 新终端的名称，仅 `newTerminal: true` 时有效 |
| `newTerminalDelay` | `number` | ❌ | 新建终端后等待多少毫秒再执行命令，仅 `newTerminal: true` 时有效。适用于终端启动时自动激活 Python 虚拟环境等场景 |
| `keepAlive` | `number` | ❌ | 终端保活间隔（秒），仅 `newTerminal: true` 时有效。定期发送心跳防止 SSH 连接超时断开，终端关闭后自动停止 |
| `keepAliveSignal` | `string` | ❌ | 保活信号字节串。覆盖全局 `terminalToolkit.keepAliveSignal`，默认 `" \b"`（空格+退格） |
| `slot` | `number` | ❌ | 绑定快捷键槽位（1-9），对应 `Ctrl+Shift+N` |

### 新建终端延迟等待（newTerminalDelay）

当终端启动时会自动激活 Python 虚拟环境（如 conda、venv）或执行其他初始化脚本时，插件若立即发送命令可能导致命令在错误的环境中运行。通过设置 `newTerminalDelay`，可以让插件等待终端初始化完成后再执行命令：

```json
{
  "激活虚拟环境并运行": {
    "command": "python train.py",
    "newTerminal": true,
    "terminalName": "训练任务",
    "newTerminalDelay": 3000
  },
  "普通命令（无需等待）": {
    "command": "echo hello",
    "newTerminal": true
  }
}
```

> **说明**：`newTerminalDelay` 单位为毫秒，仅在 `newTerminal: true` 时生效。根据虚拟环境激活所需时间调整，通常 2000~5000ms 即可。不需要等待的命令无需设置此字段。

### 终端保活（keepAlive）

SSH 连接堡垒机或目标机时，服务器通常会在一段时间无操作后自动断开连接。通过设置 `keepAlive`，插件会定期向终端发送空白心跳，保持连接活跃：

```json
{
  "SSH连接堡垒机": {
    "command": [
      "ssh user@jump-host",
      "your_password_here"
    ],
    "newTerminal": true,
    "terminalName": "堡垒机",
    "keepAlive": 60
  },
  "SSH跳转目标机": {
    "command": [
      "ssh user@target-host",
      "target_password_here"
    ],
    "newTerminal": true,
    "terminalName": "目标机",
    "keepAlive": 60
  }
}
```

> **说明**：
> - `keepAlive` 单位为**秒**
> - 插件每隔指定秒数向终端发送一段保活信号字节（默认空格+退格 `" \b"`，shell 行编辑器会立即抹除，对用户无感）
> - 信号字节可通过全局设置 `terminalToolkit.keepAliveSignal` 修改，或在命令配置中加 `"keepAliveSignal": "..."` 单独覆盖（适配只认特定字节的堡垒机）
> - 终端关闭后保活定时器自动停止，无需手动清理
> - 详细日志可在「输出」面板下拉选择「Terminal Toolkit」查看（`[KeepAlive]` 前缀）
> - 如需手动停止保活，切换到目标终端后执行命令面板（`Ctrl+Shift+P`）→ `Terminal Toolkit: 停止当前终端保活`

### 完整示例配置

```json
{
  "列出文件": "ls -la",
  "查看Git状态": "git status",
  "Git日志": "git log --oneline -10",
  "安装依赖": "npm install",
  "启动开发服务器": {
    "command": "npm run dev",
    "newTerminal": true,
    "terminalName": "Dev Server",
    "slot": 1
  },
  "运行测试": {
    "command": "npm test",
    "slot": 2
  },
  "清屏": "clear",
  "切换Git分支": "git checkout ${input:分支名}",
  "新建Git分支": "git checkout -b ${input:新分支名}",
  "SSH登录(自动填充密码)": {
    "command": [
      "ssh root@192.168.1.100",
      "your_password_here"
    ],
    "newTerminal": true,
    "terminalName": "SSH-服务器"
  },
  "SSH连接(交互输入密码)": "ssh ${input:用户名:root}@${input:主机地址}",
  "Python训练任务(等待虚拟环境激活)": {
    "command": "python train.py --epochs 100",
    "newTerminal": true,
    "terminalName": "训练任务",
    "newTerminalDelay": 3000
  },
  "SSH连接堡垒机(保活)": {
    "command": [
      "ssh user@jump-host",
      "your_password_here"
    ],
    "newTerminal": true,
    "terminalName": "堡垒机",
    "keepAlive": 60
  },
  "拉取并重启服务": [
    "git pull",
    "npm install",
    "npm run build",
    "pm2 restart all"
  ],
  "提交代码": {
    "command": [
      "git add .",
      "git commit -m '${input:提交信息}'",
      "git push"
    ],
    "slot": 3
  }
}
```

## 图标说明

| 图标 | 含义 |
|------|------|
| 🖥️ 新终端图标 | 配置了 `newTerminal: true`，点击新开终端执行 |
| ⌨️ 键盘图标 | 配置了 `slot`，已绑定快捷键 |
| 🖥️ 终端图标 | 普通命令，发送到当前终端 |
| ✏️ 编辑图标 | 需要输入参数的命令 |
| 📋 列表图标 | 多条命令顺序执行 |

## 工具栏按钮

| 图标 | 功能 |
|------|------|
| 🔄 刷新 | 重新加载配置文件，刷新命令列表 |
| ⚙️ 设置 | 打开配置文件（不存在则自动创建默认配置） |

## 插件设置

| 设置项 | 类型 | 默认值 | 说明 |
|--------|------|--------|------|
| `terminalToolkit.configFile` | string | `""` | 自定义配置文件路径。留空则使用工作区 `.vscode/terminal-toolkit.json` |
| `terminalToolkit.sshPasswordDelay` | number | `2000` | SSH 命令发送后等待密码提示的延迟时间（毫秒）。网络较慢时可适当增大 |
| `terminalToolkit.keepAliveSignal` | string | `" \b"` | 全局保活信号字节串。默认空格+退格，shell 行编辑器会立即抹除。命令级 `keepAliveSignal` 字段可覆盖此值 |

## 开发与构建

```bash
# 安装依赖
npm install

# 编译
npm run compile

# 监听模式（开发时使用）
npm run watch

# 打包为 .vsix
npx vsce package --allow-missing-repository --out terminal-toolkit-1.0.0.vsix
```

## 许可证

MIT
