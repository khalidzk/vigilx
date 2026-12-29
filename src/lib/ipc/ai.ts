import { invokeCommand } from "./client";
import type { AiProtocol } from "../ai/model";

/** 测试连接 = 拉模型列表；密钥瞬态传入 Rust，不落盘（ADR-0007）。 */
export function aiTestConnection(protocol: AiProtocol, baseUrl: string, apiKey: string): Promise<string[]> {
  return invokeCommand<string[]>("ai_test_connection", { protocol, baseUrl, apiKey });
}
