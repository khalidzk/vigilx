/**
 * 危险命令识别（命令条 / 终端注入前确认 + 审计）。
 * 只拦截"命令位"上的破坏性命令与 rm 递归强制删除；参数里出现同名词汇不算（grep shutdown 合法）。
 */
const SEGMENT_SPLIT = /&&|\|\||;|\||\n/;
const SUDO_PREFIX = /^(sudo|doas)\s+/;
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

function flagsOf(segment: string): Set<string> {
  const flags = new Set<string>();
  for (const token of segment.split(/\s+/)) {
    if (/^-[a-zA-Z]+$/.test(token)) {
      for (const letter of token.slice(1)) flags.add(letter.toLowerCase());
    }
  }
  return flags;
}

function isDangerousSegment(segment: string): boolean {
  const trimmed = segment.trim().replace(SUDO_PREFIX, "");
  if (trimmed.startsWith(":(){")) return true;
  if (/>\s*\/dev\/(sd|nvme|hd|mmcblk)/.test(trimmed)) return true;

  const [command = "", ...rest] = trimmed.split(/\s+/);
  const name = command.replace(/^.*\//, "").toLowerCase();
  const args = rest.join(" ");
  const flags = flagsOf(trimmed);

  if (DESTRUCTIVE_COMMANDS.has(name) || name.startsWith("mkfs.")) return true;
  if (name === "rm") return flags.has("r") && flags.has("f");
  if (name === "dd") return /\bif=/.test(args) && /\bof=\/dev\//.test(args);
  if ((name === "chmod" || name === "chown") && (flags.has("r") || flags.has("R"))) {
    return /\s\/(\s|$)/.test(` ${args} `) || /\s\/\*/.test(args);
  }
  if (name === "systemctl") {
    return /\b(stop|disable|mask)\b/.test(args) && /\bssh(d)?(\.service)?\b/.test(args);
  }
  return false;
}

/** 命令是否危险：按 `&&` / `;` / `|` 拆段后逐段判断。 */
export function isDangerousCommand(command: string): boolean {
  return command
    .split(SEGMENT_SPLIT)
    .some((segment) => segment.trim() !== "" && isDangerousSegment(segment));
}
