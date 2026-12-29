import type { ChatMessage, ToolCall, ToolOutcome, ToolSpec } from "../ipc/ai";
import { getErrorCode } from "../ipc/errors";
import { toolSide } from "./tools";

/** 工具循环轮数护栏：防止模型无限调用工具。 */
export const DEFAULT_MAX_TOOL_ROUNDS = 8;

/** 受上下文注入开关约束的工具（SPEC-0006 §3.5，默认关闭）。 */
const CONTEXT_GATED_TOOLS: Record<string, "screen" | "snapshot"> = {
  "terminal.screen.read": "screen",
  "monitor.snapshot": "snapshot",
};

export interface ConversationDeps {
  /** 工具注册表（Rust 单一事实来源）；用于 wire 名归一。 */
  specs: ToolSpec[];
  /** 一轮对话；返回该轮模型请求的工具调用（文本增量由 UI 另行消费）。 */
  streamRound: (messages: ChatMessage[]) => Promise<ToolCall[]>;
  /** 宿主工具执行；审批类工具由 approve 返回的 approvalId 放行。 */
  executeHost: (call: ToolCall, approvalId?: string) => Promise<ToolOutcome>;
  executeUi: (call: ToolCall, logicalName: string) => Promise<ToolOutcome>;
  /**
   * 审批钩子：只对 risk=approval 的宿主工具调用；返回后端签发的 approvalId，
   * 拒绝 / 过期 / 失败返回 null（结果回填 ai.approval_denied，不执行）。
   */
  approve?: (call: ToolCall) => Promise<string | null>;
  context: { screen: boolean; snapshot: boolean };
  maxRounds?: number;
}

/** wire 名 / 逻辑名 → 注册表逻辑名；未注册返回 null。 */
export function logicalToolName(specs: ToolSpec[], name: string): string | null {
  const spec = specs.find((entry) => entry.name === name || entry.name.replace(/\./g, "_") === name);
  return spec ? spec.name : null;
}

function approvalRisk(specs: ToolSpec[], logicalName: string): boolean {
  return specs.find((entry) => entry.name === logicalName)?.risk === "approval";
}

function errorResult(callId: string, code: string): ToolOutcome {
  return { callId, output: code, truncated: false, exitCode: null, durationMs: null };
}

/**
 * 驱动「对话 → 工具调用 → 结果回填 → 再对话」循环，返回最终消息历史。
 * 设置门关闭 / 未知工具 / 执行失败都以错误结果回填（不静默、不崩溃）；超轮数抛 ai.loop_limit。
 */
export async function runConversation(
  deps: ConversationDeps,
  history: ChatMessage[],
): Promise<ChatMessage[]> {
  const maxRounds = deps.maxRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
  const messages: ChatMessage[] = [...history];
  for (let round = 0; round < maxRounds; round += 1) {
    const calls = await deps.streamRound(messages);
    if (calls.length === 0) {
      return messages;
    }
    messages.push({
      role: "assistant",
      content: "",
      toolCalls: calls.map((call) => ({ id: call.id, name: call.name, arguments: call.arguments })),
    });
    for (const call of calls) {
      const logical = logicalToolName(deps.specs, call.name);
      let result: ToolOutcome;
      if (!logical) {
        result = errorResult(call.id, "error.ai.tool_unknown");
      } else {
        const gate = CONTEXT_GATED_TOOLS[logical];
        if (gate && !deps.context[gate]) {
          result = errorResult(call.id, "error.ai.context_disabled");
        } else {
          try {
            if (toolSide(logical) === "ui") {
              result = await deps.executeUi(call, logical);
            } else {
              let approvalId: string | undefined;
              if (approvalRisk(deps.specs, logical)) {
                const granted = deps.approve ? await deps.approve(call) : null;
                if (!granted) throw { code: "ai.approval_denied", message: "approval was not granted" };
                approvalId = granted;
              }
              result = await deps.executeHost(call, approvalId);
            }
          } catch (error) {
            const code = getErrorCode(error) ?? "internal.failed";
            result = errorResult(call.id, code.startsWith("error.") ? code : `error.${code}`);
          }
        }
      }
      messages.push({ role: "tool", content: result.output, toolCallId: call.id });
    }
  }
  throw { code: "ai.loop_limit", message: "tool loop exceeded max rounds" };
}
