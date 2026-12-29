import { invokeCommand } from "./client";
import type { AiProtocol } from "../ai/model";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { ChatMessage } from "./bindings/ChatMessage";
import type { ChatRequest } from "./bindings/ChatRequest";
import type { ChatStreamChunk } from "./bindings/ChatStreamChunk";

export type { ChatMessage, ChatRequest, ChatStreamChunk };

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
