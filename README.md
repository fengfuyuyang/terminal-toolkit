# Terminal Commands

一个 VSCode 插件，让你在侧边栏管理并一键发送预设命令到终端，支持动态参数输入和多命令顺序执行。

## 功能特性

- 📋 在活动栏侧边栏显示所有预设命令列表
- ⚡ 点击命令即可发送到当前活动终端
- ✏️ 支持 `${input:变量名}` 占位符，点击时弹出输入框
- 🔒 变量名含"密码"/"password"/"pwd"时自动隐藏输入内容
- 📋 支持多条命令顺序执行（逐条发送到终端，支持 shell 切换、用户切换等场景）
- 📝 通过 JSON 文件灵活配置命令
- 🔄 配置文件修改后自动刷新列表
- ➕ 支持自定义配置文件路径

## 安装方式

在 VSCode 中：`Extensions` → `...` → `Install from VSIX...` → 选择 `terminal-commands.vsix`

## 配置文件格式

插件默认读取工作区根目录下的 `.vscode/terminal-commands.json`。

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
  "SSH连接": "sshpass -p '${input:密码}' ssh ${input:用户名:root}@${input:主机地址}",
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
  ],
  "部署到服务器": [
    "npm run build",
    "sshpass -p '${input:密码}' scp -r dist/ root@${input:服务器地址}:/var/www/html/"
  ]
}
```

> 多条命令中同样支持 `${input:...}` 占位符，所有命令的参数会在执行前统一收集。

### SSH 自动输入密码

直接使用 `sshpass` 命令，配合 `${input:密码}` 占位符（输入时自动隐藏内容）：

```json
{
  "SSH到服务器": "sshpass -p '${input:密码}' ssh ${input:用户名:root}@${input:主机地址}",
  "SCP上传文件": "sshpass -p '${input:密码}' scp ${input:本地文件} root@${input:主机地址}:${input:远程路径:/tmp/}"
}
```

> 需要系统安装 `sshpass`：
> - Ubuntu/Debian：`sudo apt install sshpass`
> - macOS：`brew install sshpass`
> - CentOS/RHEL：`sudo yum install sshpass`

### 完整示例配置

```json
{
  "列出文件": "ls -la",
  "查看Git状态": "git status",
  "Git日志": "git log --oneline -10",
  "安装依赖": "npm install",
  "启动开发服务器": "npm run dev",
  "运行测试": "npm test",
  "清屏": "clear",
  "切换Git分支": "git checkout ${input:分支名}",
  "新建Git分支": "git checkout -b ${input:新分支名}",
  "SSH连接": "sshpass -p '${input:密码}' ssh ${input:用户名:root}@${input:主机地址}",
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

## 图标说明

| 图标 | 含义 |
|------|------|
| 🖥️ 终端图标 | 普通命令，直接发送 |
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
| `terminalCommands.configFile` | string | `""` | 自定义配置文件路径。留空则使用工作区 `.vscode/terminal-commands.json` |

## 开发与构建

```bash
# 安装依赖
npm install

# 编译
npm run compile

# 监听模式（开发时使用）
npm run watch

# 打包为 .vsix
npx vsce package --allow-missing-repository --out terminal-commands.vsix
```

## 许可证

MIT
