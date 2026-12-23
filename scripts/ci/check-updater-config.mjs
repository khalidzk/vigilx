#!/usr/bin/env node
// 更新器配置守卫：公钥必须已配置（可解码 minisign 公钥），端点必须是 channels 分支的 https URL。
// 红线：未配置签名公钥时禁止发 Edge 版本（ADR-0003 §2.5）。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export function validateUpdaterConfig(config) {
  const violations = [];
  const updater = config?.plugins?.updater;
  if (!updater) return ["tauri.conf.json 缺少 plugins.updater 配置"];
  const pubkey = typeof updater.pubkey === "string" ? updater.pubkey.trim() : "";
  if (!pubkey) {
    violations.push("plugins.updater.pubkey 为空：请先完成签名密钥初始化（tauri signer generate）");
  } else {
    try {
      const decoded = Buffer.from(pubkey, "base64");
      const text = decoded.toString("latin1");
      const hasComment = text.includes("untrusted comment: minisign public key");
      const hasKeyLine = text.split(/\r?\n/).some((line) => /^R[A-Za-z0-9+/]{10,}$/.test(line));
      if (!hasComment || !hasKeyLine) {
        violations.push("plugins.updater.pubkey 不是 minisign 公钥文件（应为 .pub 内容的 base64：注释行 + RW 开头的密钥行）");
      }
    } catch {
      violations.push("plugins.updater.pubkey 不是合法 base64");
    }
  }
  const endpoints = Array.isArray(updater.endpoints) ? updater.endpoints : [];
  if (endpoints.length === 0) {
    violations.push("plugins.updater.endpoints 为空");
  }
  for (const endpoint of endpoints) {
    if (!/^https:\/\/raw\.githubusercontent\.com\/.+\/channels\/(daily|stable)\.json$/.test(endpoint)) {
      violations.push(`endpoints 必须指向 channels 分支的 daily/stable.json：${endpoint}`);
    }
  }
  return violations;
}

function main() {
  const configPath = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "src-tauri/tauri.conf.json");
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const violations = validateUpdaterConfig(config);
  if (violations.length > 0) {
    console.error("updater config check failed:");
    for (const violation of violations) console.error(`- ${violation}`);
    return 1;
  }
  console.log("updater config check passed");
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
