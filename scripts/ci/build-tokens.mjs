#!/usr/bin/env node
// 编译 DTCG token（primitive + dark/light semantic）为 CSS 变量，并校验主题对比度（WCAG AA）。
// --check：生成结果与已提交文件不一致（或对比度不足）时退出 1。
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

function flattenTokens(node, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(node ?? {})) {
    const name = prefix ? `${prefix}-${key}` : key;
    if (value && typeof value === "object" && "$value" in value) {
      out[name] = value.$value;
    } else if (value && typeof value === "object") {
      flattenTokens(value, name, out);
    }
  }
  return out;
}

function resolveReferences(values) {
  const resolved = { ...values };
  const reference = /^\{([^}]+)\}$/;
  for (let pass = 0; pass < 8; pass += 1) {
    let changed = false;
    for (const [name, value] of Object.entries(resolved)) {
      const match = typeof value === "string" ? value.match(reference) : null;
      if (match) {
        const target = resolved[match[1].replaceAll(".", "-")];
        if (target === undefined) throw new Error(`token ${name} 引用了不存在的 ${match[1]}`);
        resolved[name] = target;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const dangling = Object.entries(resolved).filter(([, value]) => typeof value === "string" && value.startsWith("{"));
  if (dangling.length > 0) throw new Error(`存在未解析引用：${dangling.map(([name]) => name).join(", ")}`);
  return resolved;
}

function luminance(hex) {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const raw = parseInt(value.slice(offset, offset + 2), 16) / 255;
    return raw <= 0.03928 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function contrastRatio(foreground, background) {
  const l1 = luminance(foreground);
  const l2 = luminance(background);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function validateThemeContrast(semantic) {
  const pairs = [
    ["text-primary", "surface-0", 4.5],
    ["text-muted", "surface-0", 4.5],
    ["accent", "surface-0", 3],
    ["status-success", "surface-0", 3],
    ["status-warn", "surface-0", 3],
    ["status-danger", "surface-0", 3],
  ];
  const failures = [];
  for (const [foregroundName, backgroundName, minimum] of pairs) {
    const foreground = semantic[foregroundName];
    const background = semantic[backgroundName];
    if (!foreground || !background) {
      failures.push(`缺少 ${foregroundName}/${backgroundName}`);
      continue;
    }
    const ratio = contrastRatio(foreground, background);
    if (ratio < minimum) failures.push(`${foregroundName} on ${backgroundName} = ${ratio.toFixed(2)} < ${minimum}`);
  }
  return failures;
}

export function buildTokensCss(primitive, themes) {
  const emit = (selector, values) => {
    const lines = Object.entries(resolveReferences({ ...flattenTokens(primitive), ...flattenTokens(values) })).map(
      ([name, value]) => `  --${name}: ${value};`,
    );
    return `${selector} {\n${lines.join("\n")}\n}`;
  };
  return [
    "/* 本文件由 scripts/ci/build-tokens.mjs 生成，请勿手改；运行 pnpm tokens:build 重新生成。 */",
    emit(":root", themes.dark),
    emit('[data-theme="dark"]', themes.dark),
    emit('[data-theme="light"]', themes.light),
    "",
  ].join("\n");
}

function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const tokensDir = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "src/styles/tokens");
  const outPath = path.join(tokensDir, "..", "generated/tokens.css");
  const primitive = JSON.parse(readFileSync(path.join(tokensDir, "primitive.tokens.json"), "utf8"));
  const themes = {
    dark: JSON.parse(readFileSync(path.join(tokensDir, "dark.tokens.json"), "utf8")),
    light: JSON.parse(readFileSync(path.join(tokensDir, "light.tokens.json"), "utf8")),
  };
  const css = buildTokensCss(primitive, themes);
  const contrastFailures = [
    ...validateThemeContrast(resolveReferences({ ...flattenTokens(primitive), ...flattenTokens(themes.dark) })).map((f) => `dark: ${f}`),
    ...validateThemeContrast(resolveReferences({ ...flattenTokens(primitive), ...flattenTokens(themes.light) })).map((f) => `light: ${f}`),
  ];
  if (contrastFailures.length > 0) {
    console.error("build-tokens: 对比度不达标：");
    for (const failure of contrastFailures) console.error(`- ${failure}`);
    return 1;
  }
  if (check) {
    const current = readFileSync(outPath, "utf8");
    if (current !== css) {
      console.error("build-tokens: 生成文件与 token 源不一致，请运行 pnpm tokens:build");
      return 1;
    }
    console.log("build-tokens check passed");
    return 0;
  }
  writeFileSync(outPath, css);
  console.log(`build-tokens: 写入 ${outPath}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
