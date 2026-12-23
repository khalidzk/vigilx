import { describe, expect, it } from "vitest";
import { flush } from "solid-js";
import { createI18n, detectLocale } from "./runtime";
import { describeError } from "../ipc/errors";
import type { MessageKey } from "./types";

describe("createI18n", () => {
  it("translates with parameters and switches locales after flush", () => {
    const i18n = createI18n("zh-CN");
    expect(i18n.t("error.updater.check_failed", { detail: "timeout" })).toBe("检查更新失败：timeout。请稍后重试。");
    i18n.setLocale("en-US");
    flush();
    expect(i18n.locale()).toBe("en-US");
    expect(i18n.t("error.updater.check_failed", { detail: "timeout" })).toBe("Update check failed: timeout. Please retry later.");
  });

  it("falls back to the key itself for unknown keys", () => {
    const i18n = createI18n("en-US");
    const missing = "error.not_in_catalog" as MessageKey;
    expect(i18n.t(missing)).toBe("error.not_in_catalog");
    expect(i18n.hasMessage("app.name")).toBe(true);
    expect(i18n.hasMessage(missing)).toBe(false);
  });

  it("detects zh systems as zh-CN and others as en-US", () => {
    expect(detectLocale("zh-CN")).toBe("zh-CN");
    expect(detectLocale("en-US")).toBe("en-US");
    expect(detectLocale(undefined)).toBe("en-US");
  });
});

describe("describeError", () => {
  const i18n = createI18n("zh-CN");
  const t = (key: MessageKey, params?: Record<string, unknown>) => i18n.t(key, params);
  const hasMessage = (key: MessageKey) => i18n.hasMessage(key);

  it("localizes known error codes with params", () => {
    expect(describeError({ code: "updater.no_update", message: "already up to date", params: {} }, t, hasMessage)).toBe("当前已是最新版本。");
    expect(describeError({ code: "ssh.failed", message: "ssh error: refused", params: { detail: "refused" } }, t, hasMessage)).toBe("SSH 连接失败：refused。请检查地址、端口与凭据。");
  });

  it("falls back to the technical message for unknown codes", () => {
    expect(describeError({ code: "future.code", message: "not yet translated", params: {} }, t, hasMessage)).toBe("not yet translated");
  });

  it("stringifies non-object errors", () => {
    expect(describeError("boom", t, hasMessage)).toBe("boom");
  });
});
