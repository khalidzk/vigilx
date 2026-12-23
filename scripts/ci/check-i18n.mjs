#!/usr/bin/env node
// i18n 门禁：en-US 与源语言 zh-CN 键集合一致；ICU 占位符一致；所有条目可被 IntlMessageFormat 解析。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { IntlMessageFormat } from "intl-messageformat";

const messagesDir = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "src/lib/i18n/messages");
const load = (locale) => JSON.parse(readFileSync(path.join(messagesDir, `${locale}.json`), "utf8"));
const placeholders = (template) => [...template.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]).sort();

function main() {
  const violations = [];
  const zh = load("zh-CN");
  const en = load("en-US");
  const zhKeys = new Set(Object.keys(zh));
  const enKeys = new Set(Object.keys(en));
  for (const key of zhKeys) {
    if (!enKeys.has(key)) violations.push(`en-US 缺少键：${key}`);
    else {
      const missing = placeholders(zh[key]).filter((p) => !placeholders(en[key]).includes(p));
      const extra = placeholders(en[key]).filter((p) => !placeholders(zh[key]).includes(p));
      for (const p of missing) violations.push(`en-US ${key} 缺少占位符 {${p}}`);
      for (const p of extra) violations.push(`en-US ${key} 多出占位符 {${p}}`);
    }
    try {
      new IntlMessageFormat(zh[key], "zh-CN");
    } catch (error) {
      violations.push(`zh-CN ${key} ICU 解析失败：${error.message}`);
    }
  }
  for (const key of enKeys) {
    if (!zhKeys.has(key)) violations.push(`en-US 多出键：${key}（源语言 zh-CN 未定义）`);
    try {
      new IntlMessageFormat(en[key], "en-US");
    } catch (error) {
      violations.push(`en-US ${key} ICU 解析失败：${error.message}`);
    }
  }
  if (violations.length > 0) {
    console.error(`check-i18n failed: ${violations.length} 处`);
    for (const violation of violations) console.error(`- ${violation}`);
    return 1;
  }
  console.log(`check-i18n passed (${zhKeys.size} keys, zh-CN + en-US)`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
