import { invokeCommand } from "./client";
import type { AiProtocol } from "../ai/model";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ChatMessage } from "./bindings/ChatMessage";
import type { ChatRequest } from "./bindings/ChatRequest";
import type { ChatStreamChunk } from "./bindings/ChatStreamChunk";
import type { AssistantToolCall } from "./bindings/AssistantToolCall";
import type { ToolCallEvent } from "./bindings/ToolCallEvent";
import type { ToolCall } from "./bindings/ToolCall";
import type { ToolOutcome } from "./bindings/ToolOutcome";
import type { ToolSpec } from "./bindings/ToolSpec";
import type { ApprovalLevel } from "./bindings/ApprovalLevel";
import type { ApprovalTicket } from "./bindings/ApprovalTicket";

export type {
  AssistantToolCall,
  ChatMessage,
  ChatRequest,
  ChatStreamChunk,
  ToolCall,
  ToolCallEvent,
  ToolOutcome,
  ToolSpec,
  ApprovalLevel,
  ApprovalTicket,
};

export type ApprovalDecisionInput = {
  id: string;
  approved: boolean;
  sessionAllowed?: boolean;
  confirmation?: string;
};

/** 测试连接 = 拉模型列表；密钥瞬态传入 Rust，不落盘（ADR-0007）。 */
export function aiTestConnection(protocol: AiProtocol, baseUrl: string, apiKey: string): Promise<string[]> {
  return invokeCommand<string[]>("ai_test_connection", { protocol, baseUrl, apiKey });
}

/** 流式对话：增量经 ai://stream 事件回调；invoke 在流结束时 resolve。 */
export function aiChatStream(request: ChatRequest): Promise<void> {
  return invokeCommand<void>("ai_chat_stream", { request });
}

/** 订阅流式增量（按 requestId 过滤由调用方负责）。 */
export function onAiStream(handler: (chunk: ChatStreamChunk) => void): Promise<UnlistenFn> {
  return listen<ChatStreamChunk>("ai://stream", (event) => handler(event.payload));
}

/** 订阅工具调用事件（name 为 wire 名，消费方经注册表归一）。 */
export function onAiToolCall(handler: (event: ToolCallEvent) => void): Promise<UnlistenFn> {
  return listen<ToolCallEvent>("ai://tool-call", (event) => handler(event.payload));
}

/** 工具注册表（Rust 单一事实来源）；UI 渲染与供应商 tools 参数都用它。 */
export function aiToolSpecs(): Promise<ToolSpec[]> {
  return invokeCommand<ToolSpec[]>("ai_tool_specs");
}

/** 执行一次工具调用；审批类必须携带后端签发且完全匹配的 approvalId。 */
export function aiToolExecute(call: ToolCall, approvalId?: string): Promise<ToolOutcome> {
  return invokeCommand<ToolOutcome>("ai_tool_execute", { call, approvalId });
}

/** 创建审批记录（后端签发凭据）；pending 时展示审批卡。 */
export function aiApprovalBegin(call: ToolCall, level: ApprovalLevel, hosts: string[]): Promise<ApprovalTicket> {
  return invokeCommand<ApprovalTicket>("ai_approval_begin", { call, level, hosts });
}

/** 创建计划级审批记录（一次审批覆盖整个矩阵计划，ADR-0008 §5）。 */
export function aiApprovalBeginPlan(calls: ToolCall[], level: ApprovalLevel, hosts: string[]): Promise<ApprovalTicket> {
  return invokeCommand<ApprovalTicket>("ai_approval_begin_plan", { calls, level, hosts });
}

/** 提交审批决议；决议与执行均记录审计（ADR-0008）。 */
export function aiApprovalResolve(decision: ApprovalDecisionInput): Promise<void> {
  return invokeCommand<void>("ai_approval_resolve", { decision });
}
