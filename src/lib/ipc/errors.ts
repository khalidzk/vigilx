import type { MessageKey } from "../i18n/types";

/** Tauri IPC 错误的稳定形状（Rust VigilxError 序列化）。 */
export interface VigilxErrorLike {
  code?: unknown;
  message?: unknown;
  params?: unknown;
}

export function getErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as VigilxErrorLike).code;
    if (typeof code === "string") return code;
  }
  return null;
}

export interface HostKeyReport {
  stored: string;
  presented: string;
}

/** Rust message 契约：`stored <old>, server presented <new>`；解析失败返回 null。 */
export function parseHostKeyChanged(error: unknown): HostKeyReport | null {
  const message = messageOf(error);
  const match = message.match(/stored\s+(.+?),\s*server presented\s+(.+)$/);
  return match ? { stored: match[1], presented: match[2] } : null;
}

function paramsOf(error: unknown): Record<string, unknown> {
  if (typeof error === "object" && error !== null && "params" in error) {
    const params = (error as VigilxErrorLike).params;
    if (typeof params === "object" && params !== null) return params as Record<string, unknown>;
  }
  return {};
}

function messageOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as VigilxErrorLike).message;
    if (typeof message === "string" && message) return message;
  }
  return String(error);
}

/**
 * 把 IPC 错误转成本地化文案：优先 `error.<code>`，code 没有文案时回退 Rust 的
 * 英文技术说明，再回退字符串本身。
 */
export function describeError(
  error: unknown,
  t: (key: MessageKey, params?: Record<string, unknown>) => string,
  hasMessage: (key: MessageKey) => boolean,
): string {
  const code = getErrorCode(error);
  if (code) {
    const key = `error.${code}` as MessageKey;
    if (hasMessage(key)) return t(key, paramsOf(error));
    return messageOf(error);
  }
  // 服务层可能抛裸 i18n 键（如 ai.error.apiKeyRequired / credential.missing）：先查键再回退原文。
  const message = messageOf(error);
  if (hasMessage(message as MessageKey)) return t(message as MessageKey);
  return message;
}
