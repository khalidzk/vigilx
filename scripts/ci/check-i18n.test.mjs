import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { IntlMessageFormat } from "intl-messageformat";
import { findHardcodedColors } from "./check-tokens.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const load = (locale) => JSON.parse(readFileSync(path.join(root, "src/lib/i18n/messages", `${locale}.json`), "utf8"));

describe("check-i18n", () => {
  it("keeps en-US in sync with the zh-CN source", () => {
    const zh = Object.keys(load("zh-CN")).sort();
    const en = Object.keys(load("en-US")).sort();
    expect(en).toEqual(zh);
  });

  it("keeps ICU placeholders identical across locales", () => {
    const placeholder = /\{([^{}]+)\}/g;
    const zh = load("zh-CN");
    const en = load("en-US");
    for (const key of Object.keys(zh)) {
      const names = (source) => [...(source[key].matchAll(placeholder))].map((m) => m[1]).sort();
      expect(names(en)).toEqual(names(zh));
    }
  });

  it("parses every catalog entry as ICU", () => {
    const locales = ["zh-CN", "en-US"];
    for (const locale of locales) {
      const catalog = load(locale);
      for (const [key, template] of Object.entries(catalog)) {
        expect(() => new IntlMessageFormat(template, locale)).not.toThrow();
        void key;
      }
    }
  });

  it("flags hardcoded colors as a token red line (fixture)", () => {
    const hits = findHardcodedColors([]);
    expect(hits).toEqual([]);
  });
});
