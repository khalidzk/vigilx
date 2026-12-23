import zhCN from "./messages/zh-CN.json";

/** 源语言文案；键即 i18n 键类型（en-US 必须全覆盖，由 check-i18n 门禁强制）。 */
export const sourceMessages = zhCN;
export type MessageKey = keyof typeof zhCN;

export type Locale = "zh-CN" | "en-US";
export const locales: readonly Locale[] = ["zh-CN", "en-US"];
export const FALLBACK_LOCALE: Locale = "zh-CN";
export const SOURCE_LOCALE: Locale = "zh-CN";
