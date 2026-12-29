/** AI 供应商配置（ADR-0007）：SQLite 只存非敏感字段，密钥仅 keyring（key = ai:<id>）。 */
export type AiProtocol = "openai" | "anthropic";

export interface AiProvider {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
}

export interface AiProviderInput {
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  /** 新建必填；编辑留空 = 保留原密钥。 */
  apiKey: string;
}

export type AiProviderFieldErrors = Partial<Record<"name" | "baseUrl" | "model" | "apiKey", string>>;

export function validateAiProviderInput(input: AiProviderInput, editing: boolean): AiProviderFieldErrors {
  const errors: AiProviderFieldErrors = {};
  if (!input.name.trim()) errors.name = "ai.error.nameRequired";
  if (!input.baseUrl.trim()) errors.baseUrl = "ai.error.baseUrlRequired";
  if (!input.model.trim()) errors.model = "ai.error.modelRequired";
  if (!editing && !input.apiKey.trim()) errors.apiKey = "ai.error.apiKeyRequired";
  return errors;
}
