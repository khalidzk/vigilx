import type { ToolCall, ToolSpec } from "../ipc/ai";
import { isDangerousCommand } from "../terminal/dangerous";

/** AI 审批三级（ADR-0008）；危险核心规则固定，优先于用户白名单。 */
export type ApprovalLevel = "readonly" | "change" | "dangerous";

export interface AiApprovalSettings {
  readOnlyAllowlist: string[];
  maxConcurrent: number;
}

export interface AiApprovalContext {
  id: string;
  logicalName: string;
  level: ApprovalLevel;
  command?: string;
  hosts: string[];
}

export type ApprovalDecisionInput = {
  approved: boolean;
  sessionAllowed?: boolean;
  confirmation?: string;
};

export type ApprovalDecision = {
  approved: boolean;
  sessionAllowed: boolean;
  auto: boolean;
  reason?: "dangerous_batch_denied" | "dangerous_requires_single_host" | "hostname_mismatch" | "denied";
};

interface PendingApproval {
  context: AiApprovalContext;
  resolve: (decision: ApprovalDecision) => void;
}

const FIXED_READONLY_COMMANDS = new Set(["ls", "cat", "ps", "df", "ss", "top", "free"]);
const SYSTEM_COMMAND_DIRECTORIES = ["/bin/", "/usr/bin/", "/sbin/", "/usr/sbin/"];
const JOURNALCTL_READONLY_FLAGS = new Set([
  "--since",
  "--until",
  "--grep",
  "--output",
  "--no-pager",
  "--reverse",
  "--utc",
  "--cursor",
  "--merge",
  "--directory",
  "--file",
  "--root",
  "--header",
  "--list-boots",
  "--disk-usage",
  "--verify",
  "--field",
  "--fields",
  "--quiet",
  "--json",
  "--boot",
  "--unit",
  "--lines",
  "--follow",
  "--priority",
  "--dmesg",
]);
const JOURNALCTL_READONLY_SHORT_FLAGS = new Set(["u", "b", "n", "f", "p", "k"]);

function tokenizeReadonlySegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let hasToken = false;
  let quote: string | null = null;
  for (let index = 0; index < segment.length; index += 1) {
    const character = segment[index];
    const next = segment[index + 1];
    if (quote === null && /\s/.test(character)) {
      if (hasToken) tokens.push(current);
      current = "";
      hasToken = false;
      continue;
    }
    hasToken = true;
    if (character === "\\" && next !== undefined) {
      current += character + next;
      index += 1;
      continue;
    }
    if (quote === "'") {
      if (character === "'") quote = null;
      else current += character;
      continue;
    }
    if (quote === '"') {
      if (character === '"') quote = null;
      else current += character;
      continue;
    }
    if (quote === null && (character === "'" || character === '"')) {
      quote = character;
      continue;
    }
    current += character;
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

function hasUnsafeReadonlySyntax(segment: string): boolean {
  let quote: string | null = null;
  for (let index = 0; index < segment.length; index += 1) {
    const character = segment[index];
    const next = segment[index + 1];
    if (quote === "'") {
      if (character === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (character === "\\") {
        index += 1;
        continue;
      }
      if (character === "`" || (character === "$" && next === "(")) return true;
      if (character === '"') quote = null;
      continue;
    }
    if (character === "\\") {
      index += 1;
      continue;
    }
    if (character === "$" && next === "'") return true;
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if ("><{}".includes(character) || character === "`" || character === "&") return true;
    if (character === "$" && next === "(") return true;
    if (character === "(" || character === ")") return true;
  }
  return false;
}

function commandName(argv: string[]): string {
  const first = argv[0] ?? "";
  if (first.startsWith("/") && !SYSTEM_COMMAND_DIRECTORIES.some((directory) => first.startsWith(directory))) return "";
  if (first.includes("/") && !SYSTEM_COMMAND_DIRECTORIES.some((directory) => first.startsWith(directory))) return "";
  const path = SYSTEM_COMMAND_DIRECTORIES.find((directory) => first.startsWith(directory));
  const name = path ? first.slice(path.length) : first;
  return name.toLowerCase();
}

function isFixedReadonlySegment(segment: string): boolean {
  if (hasUnsafeReadonlySyntax(segment)) return false;
  const argv = tokenizeReadonlySegment(segment);
  const first = commandName(argv);
  if (first === "journalctl") return hasOnlyReadonlyJournalctlFlags(argv.slice(1));
  if (first === "systemctl") return argv[1] === "status";
  if (first === "docker") return argv[1] === "ps" || argv[1] === "logs";
  return FIXED_READONLY_COMMANDS.has(first);
}

function hasOnlyReadonlyJournalctlFlags(argv: string[]): boolean {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--") return true;
    if (token.startsWith("--")) {
      const flag = token.slice(2).split("=")[0];
      if (!JOURNALCTL_READONLY_FLAGS.has(flag)) return false;
      continue;
    }
    if (token.startsWith("-")) {
      for (const letter of token.slice(1)) {
        if (!JOURNALCTL_READONLY_SHORT_FLAGS.has(letter)) return false;
      }
      continue;
    }
    if (index > 0 && (argv[index - 1] === "-u" || argv[index - 1] === "--unit")) continue;
    if (index > 0 && (argv[index - 1] === "-p" || argv[index - 1] === "--priority")) continue;
    if (index > 0 && (argv[index - 1] === "-n" || argv[index - 1] === "--lines")) continue;
    if (index > 0 && (argv[index - 1] === "--since" || argv[index - 1] === "--until" || argv[index - 1] === "--grep" || argv[index - 1] === "--output" || argv[index - 1] === "--cursor")) continue;
    if (index > 0 && (argv[index - 1] === "--directory" || argv[index - 1] === "--file" || argv[index - 1] === "--root" || argv[index - 1] === "--field")) continue;
    if (index > 0 && (argv[index - 1] === "-b" || argv[index - 1] === "--boot")) continue;
    return false;
  }
  return true;
}

function matchesAllowlist(segment: string, allowlist: string[]): boolean {
  const normalized = segment.trim();
  return allowlist.some((entry) => normalized === entry || normalized.startsWith(`${entry} `));
}

/** 固定白名单 + 用户追加；dangerous 优先，多段命令必须每段都可读。 */
export function isReadOnlyShellCommand(command: string, settings: AiApprovalSettings): boolean {
  const segments = command.split(/(?:&&|\|\||;|\||\n)/u).map((segment) => segment.trim()).filter(Boolean);
  if (segments.length === 0) return false;
  if (hasUnsafeReadonlySyntax(command)) return false;
  return segments.every(
    (segment) => isFixedReadonlySegment(segment) || matchesAllowlist(segment, settings.readOnlyAllowlist),
  );
}

export function classifyAiToolCall(
  specs: ToolSpec[],
  call: ToolCall,
  settings: AiApprovalSettings,
): { level: ApprovalLevel; logicalName: string | null; command?: string } {
  const spec = specs.find((entry) => entry.name === call.name || entry.name.replace(/\./g, "_") === call.name);
  if (!spec) return { level: "dangerous", logicalName: null };
  if (spec.risk === "readOnly") return { level: "readonly", logicalName: spec.name };
  const command = typeof call.arguments.command === "string" ? call.arguments.command : undefined;
  if (spec.name === "shell.exec") {
    if (!command) return { level: "dangerous", logicalName: spec.name };
    return {
      level: isDangerousCommand(command) ? "dangerous" : isReadOnlyShellCommand(command, settings) ? "readonly" : "change",
      logicalName: spec.name,
      command,
    };
  }
  return { level: "change", logicalName: spec.name, command };
}

export interface ApprovalManagerOptions {
  generateId?: () => string;
  now?: () => number;
  onDecision?: (context: AiApprovalContext, decision: ApprovalDecision, at: number) => void;
}

export interface ApprovalManager {
  request: (context: Omit<AiApprovalContext, "id"> & { id?: string }) => ApprovalDecision | Promise<ApprovalDecision>;
  resolve: (id: string, input: ApprovalDecisionInput) => void;
  pending: () => AiApprovalContext[];
  pendingPromise: (id: string) => Promise<ApprovalDecision>;
}

function scopeKey(context: AiApprovalContext): string {
  return [context.logicalName, context.command ?? "", [...context.hosts].sort().join(",")].join("|");
}

/** 审批卡状态机：只读直通；危险批量直接拒绝；变更可一次 / 本会话允许。 */
export function createApprovalManager(options: ApprovalManagerOptions = {}): ApprovalManager {
  const generateId = options.generateId ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => Date.now());
  const sessionAllowed = new Set<string>();
  const pending = new Map<string, PendingApproval>();
  const decisions = new Map<string, Promise<ApprovalDecision>>();

  const audit = (context: AiApprovalContext, decision: ApprovalDecision) => {
    options.onDecision?.(context, decision, now());
  };

  return {
    request(input) {
      const context: AiApprovalContext = { ...input, id: input.id ?? generateId() };
      if (context.level === "readonly") {
        const decision: ApprovalDecision = { approved: true, sessionAllowed: false, auto: true };
        audit(context, decision);
        return decision;
      }
      if (context.level === "dangerous" && context.hosts.length > 1) {
        const decision: ApprovalDecision = { approved: false, sessionAllowed: false, auto: false, reason: "dangerous_batch_denied" };
        audit(context, decision);
        return decision;
      }
      if (context.level === "dangerous" && context.hosts.length !== 1) {
        const decision: ApprovalDecision = { approved: false, sessionAllowed: false, auto: false, reason: "dangerous_requires_single_host" };
        audit(context, decision);
        return decision;
      }
      const key = scopeKey(context);
      if (sessionAllowed.has(key)) {
        const decision: ApprovalDecision = { approved: true, sessionAllowed: true, auto: true };
        audit(context, decision);
        return decision;
      }
      const decision = new Promise<ApprovalDecision>((resolve) => {
        pending.set(context.id, { context, resolve });
      });
      decisions.set(context.id, decision);
      return decision;
    },
    resolve(id, input) {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      let decision: ApprovalDecision;
      if (!input.approved) {
        decision = { approved: false, sessionAllowed: false, auto: false, reason: "denied" };
      } else if (entry.context.level === "dangerous" && input.confirmation !== entry.context.hosts[0]) {
        decision = { approved: false, sessionAllowed: false, auto: false, reason: "hostname_mismatch" };
      } else {
        const sessionAllowedForChange = entry.context.level !== "dangerous" && input.sessionAllowed === true;
        decision = { approved: true, sessionAllowed: sessionAllowedForChange, auto: false };
        if (sessionAllowedForChange) sessionAllowed.add(scopeKey(entry.context));
      }
      audit(entry.context, decision);
      entry.resolve(decision);
    },
    pending: () => [...pending.values()].map((entry) => entry.context),
    pendingPromise: (id) => {
      const decision = decisions.get(id);
      if (!decision) return Promise.reject(new Error(`approval not found: ${id}`));
      return decision;
    },
  };
}
