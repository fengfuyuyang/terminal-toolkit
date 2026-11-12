import * as vscode from 'vscode';

export const PLACEHOLDER_REGEX = /\$\{input:([^}:]+)(?::([^}]*))?\}/g;

/**
 * 变量名是否为密码字段（用于隐藏输入和日志脱敏）
 */
export function isPasswordField(name: string): boolean {
  return /密码|password|pass(word|wd)?|pwd|secret|token|api[_ -]?key|credential/i.test(name);
}

/**
 * 收集多条命令中所有唯一占位符，统一弹出输入框，
 * 然后将所有命令中的占位符替换为用户输入的值。
 * 返回 { resolved: 替换后的命令数组, values: 占位符值映射 }；用户取消则返回 undefined。
 */
export async function resolveAllCommands(
  cmds: string[]
): Promise<{ resolved: string[]; values: Map<string, string> } | undefined> {
  const seen = new Map<string, string>();
  const order: string[] = [];

  for (const cmd of cmds) {
    PLACEHOLDER_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PLACEHOLDER_REGEX.exec(cmd)) !== null) {
      const name = match[1];
      const defaultVal = match[2] ?? '';
      if (!seen.has(name)) {
        seen.set(name, defaultVal);
        order.push(name);
      }
    }
  }

  const values = new Map<string, string>();
  for (const name of order) {
    const defaultVal = seen.get(name) ?? '';
    const masked = isPasswordField(name);
    const value = await vscode.window.showInputBox({
      title: `输入参数：${name}`,
      prompt: `请输入 "${name}" 的值`,
      value: masked ? '' : defaultVal,
      placeHolder: masked ? '（输入内容将被隐藏）' : (defaultVal || name),
      ignoreFocusOut: true,
      password: masked
    });
    if (value === undefined) { return undefined; }
    values.set(name, value);
  }

  const resolved = cmds.map(cmd => {
    PLACEHOLDER_REGEX.lastIndex = 0;
    return cmd.replace(PLACEHOLDER_REGEX, (_full, name) => values.get(name) ?? '');
  });
  return { resolved, values };
}
