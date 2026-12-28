/**
 * 危险命令识别（命令条 / 终端注入前确认 + 审计）。
 * 解析 shell 引号、常见执行包装器和递归 shell -c；参数里出现同名词汇不算（grep shutdown 合法）。
 */
const WRAPPER_COMMANDS = new Set(["sudo", "doas", "command", "time", "nice", "nohup", "env"]);
const DESTRUCTIVE_COMMANDS = new Set([
  "shutdown",
  "reboot",
  "halt",
  "poweroff",
  "init",
  "mkfs",
  "mkfs.ext4",
  "mkfs.xfs",
  "mkfs.btrfs",
  "mkfs.vfat",
  "mkfs.ntfs",
]);

function splitTopLevel(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: string | null = null;

  const endSegment = () => {
    segments.push(current);
    current = "";
  };

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    const next = command[index + 1];
    if (quote === "'") {
      current += character;
      if (character === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (character === "\\" && next === '"') {
        current += character + next;
        index += 1;
        continue;
      }
      current += character;
      if (character === '"') quote = null;
      continue;
    }
    if (character === "\\") {
      current += character + (next ?? "");
      if (next !== undefined) index += 1;
      continue;
    }
    if (quote === '"' && character === '"') {
      quote = null;
      current += character;
      continue;
    }
    if (quote === null && character === "'" || quote === null && character === '"') {
      quote = character;
      current += character;
      continue;
    }
    if (quote === null && character === "|" && next === "|") {
      endSegment();
      index += 1;
      continue;
    }
    if (quote === null && character === "&" && next === "&") {
      endSegment();
      index += 1;
      continue;
    }
    if (quote === null && (character === ";" || character === "|" || character === "\n")) {
      endSegment();
      continue;
    }
    current += character;
  }
  endSegment();
  return segments;
}

type ShellToken = { text: string };

function tokenize(segment: string): ShellToken[] {
  const tokens: ShellToken[] = [];
  let current = "";
  let hasToken = false;
  let quote: string | null = null;

  const endToken = () => {
    if (hasToken) tokens.push({ text: current });
    current = "";
    hasToken = false;
  };

  for (let index = 0; index < segment.length; index += 1) {
    const character = segment[index];
    const nextCharacter = segment[index + 1];
    if (quote === null && /\s/.test(character)) {
      endToken();
      continue;
    }
    hasToken = true;
    if (quote === "'") {
      if (character === "'") {
        quote = null;
      } else {
        current += character;
      }
      continue;
    }
    if (character === "\\") {
      if (nextCharacter !== undefined) {
        current += nextCharacter;
        index += 1;
        continue;
      }
    }
    if (quote === "'" && character === "'") {
      quote = null;
      continue;
    }
    if (quote === '"' && character === '"') {
      quote = null;
      continue;
    }
    if (quote === null && character === "$" && nextCharacter === "'") {
      quote = "'";
      index += 1;
      continue;
    }
    if (quote === null && (character === "'" || character === '"')) {
      quote = character;
      continue;
    }
    current += character;
  }
  endToken();
  return tokens;
}

function flagsOf(argv: ShellToken[]): Set<string> {
  const flags = new Set<string>();
  for (const { text } of argv) {
    if (/^-[a-zA-Z]+$/.test(text)) {
      for (const letter of text.slice(1)) flags.add(letter.toLowerCase());
      continue;
    }
    const longOption = text.match(/^--([^=]+)(?:=.*)?$/);
    if (longOption) flags.add(longOption[1].toLowerCase());
  }
  return flags;
}

function stripWrappers(argv: ShellToken[]): ShellToken[] {
  const result = [...argv];
  const commandName = (text: string) => text.replace(/^.*[/\\]/, "").replace(/^\\+/, "").toLowerCase();
  for (;;) {
    while (/^[A-Za-z_][A-Za-z0-9_.]*=/.test(result[0]?.text ?? "")) result.shift();
    const first = result[0]?.text ?? "";
    const name = commandName(first);
    if (!WRAPPER_COMMANDS.has(name)) break;
    result.shift();
    if (name === "env") {
      while (result.length > 0 && (result[0].text.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_.]*=/.test(result[0].text))) {
        const option = result[0].text;
        result.shift();
        if (/^-[u]$|^--unset$/.test(option)) result.shift();
      }
      continue;
    }
    const valueOption =
      name === "nice"
        ? /^-n$|^--adjustment$/
        : /^-[ugpCtDR]$|^--(user|group|pty|command)$/;
    while (result.length > 0 && result[0].text.startsWith("-")) {
      const option = result[0].text;
      result.shift();
      if (valueOption.test(option)) result.shift();
    }
  }
  return result;
}

function isDangerousSegment(segment: string): boolean {
  if (/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(segment)) return true;
  if (/>\s*\/dev\/(sd|nvme|hd|mmcblk)/.test(segment)) return true;

  const argv = stripWrappers(tokenize(segment));
  const command = argv[0];
  if (!command) return false;
  const rest = argv.slice(1);
  const name = command.text.replace(/^.*[/\\]/, "").replace(/^\\+/, "").toLowerCase();
  const args = rest.map(({ text }) => text).join(" ");
  const flags = flagsOf(argv);

  const shellInterpreters = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
  if (shellInterpreters.has(name)) {
    if (!flags.has("c")) return false;
    return isDangerousCommand(rest.filter(({ text }) => !text.startsWith("-")).map(({ text }) => text).join(" "));
  }
  if (name === "eval") {
    return isDangerousCommand(rest.map(({ text }) => text).join(" "));
  }

  if (DESTRUCTIVE_COMMANDS.has(name) || name.startsWith("mkfs.")) return true;
  if (name === "rm") {
    return (flags.has("r") || flags.has("recursive")) && (flags.has("f") || flags.has("force"));
  }
  if (name === "dd") return /\bif=/.test(args) && /\bof=\/dev\//.test(args);
  if ((name === "chmod" || name === "chown") && (flags.has("r") || flags.has("recursive"))) {
    return /\s\/(\s|$)/.test(` ${args} `) || /\s\/\*/.test(args);
  }
  if (name === "systemctl") {
    return /\b(stop|disable|mask)\b/.test(args) && /\bssh(d)?(\.service)?\b/.test(args);
  }
  if (name === "iptables") {
    return /\s-F(\s|$)/.test(` ${args} `) || /\bflush\b/.test(args) || /\bdelete\b/.test(args);
  }
  if (name === "nft") return /\b(flush|delete)\b/.test(args);
  if (name === "ufw") return /\b(reset|disable)\b/.test(args);
  if (name === "firewall-cmd") {
    return /--remove-(service|port|rich-rule)|--panic-on|--set-default-zone=drop/.test(args);
  }
  if (name === "psql" || name === "mysql" || name === "sqlite3") {
    return /\b(drop\s+table|drop\s+database)\b/i.test(args);
  }
  return false;
}

/** 命令是否危险：按 `&&` / `;` / `|` 拆段后逐段判断。 */
export function isDangerousCommand(command: string): boolean {
  if (/:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(command)) return true;
  return splitTopLevel(command)
    .some((segment) => segment.trim() !== "" && isDangerousSegment(segment));
}
