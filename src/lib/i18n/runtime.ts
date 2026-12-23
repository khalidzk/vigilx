import { IntlMessageFormat } from "intl-messageformat";
import { createContext, createSignal, useContext } from "solid-js";
import { FALLBACK_LOCALE, SOURCE_LOCALE, locales, sourceMessages, type Locale, type MessageKey } from "./types";
import enUS from "./messages/en-US.json";

const catalogs: Record<Locale, Partial<Record<MessageKey, string>>> = {
  "zh-CN": sourceMessages,
  "en-US": enUS,
};

const formatCache = new Map<string, IntlMessageFormat>();

function formatMessage(template: string, locale: Locale, params: Record<string, unknown> | undefined): string {
  if (!params || Object.keys(params).length === 0) return template;
  const cacheKey = `${locale}|${template}`;
  let formatter = formatCache.get(cacheKey);
  if (!formatter) {
    formatter = new IntlMessageFormat(template, locale);
    formatCache.set(cacheKey, formatter);
  }
  try {
    const formatted = formatter.format(params as Record<string, string | number>);
    return typeof formatted === "string" ? formatted : String(formatted);
  } catch (error) {
    console.error(`i18n: 消息格式化失败（${locale}）: ${template}`, error);
    return template;
  }
}

export interface I18n {
  /** 当前语言；随设置变化响应式更新。 */
  locale(): Locale;
  setLocale(locale: Locale): void;
  /** 取文案；缺失键回退源语言，再回退键名本身。调用点在 JSX / memo 中即可响应语言切换。 */
  t(key: MessageKey, params?: Record<string, unknown>): string;
  /** 键是否在某语言中存在文案。 */
  hasMessage(key: MessageKey, locale?: Locale): boolean;
}

export function createI18n(initial: Locale): I18n {
  const [locale, setLocale] = createSignal<Locale>(initial);
  const t = (key: MessageKey, params?: Record<string, unknown>): string => {
    const current = locale();
    const template = catalogs[current][key] ?? catalogs[FALLBACK_LOCALE][key];
    if (template === undefined) return key;
    return formatMessage(template, current, params);
  };
  return {
    locale,
    setLocale,
    t,
    hasMessage(key, forLocale) {
      const target = forLocale ?? locale();
      return catalogs[target][key] !== undefined;
    },
  };
}

/** 系统语言检测：zh* → zh-CN，否则 en-US。 */
export function detectLocale(language: string | undefined = typeof navigator === "undefined" ? undefined : navigator.language): Locale {
  if (language && language.toLowerCase().startsWith("zh")) return "zh-CN";
  return "en-US";
}

export const I18nContext = createContext<I18n>();

export function useI18n(): I18n {
  const i18n = useContext(I18nContext);
  if (!i18n) throw new Error("i18n: useI18n 必须在 I18nProvider 内调用");
  return i18n;
}

export { locales, SOURCE_LOCALE, FALLBACK_LOCALE, sourceMessages };
export type { Locale, MessageKey };