#!/usr/bin/env node
// 晋升门禁（ADR-0003 §2.3）：行内 PRD 条目全部 implemented / deferred（带原因）才算就绪。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const DONE_STATUSES = new Set(["implemented", "deferred"]);

export function assessLine(manifest, line) {
  const release = (manifest.releases ?? []).find((release) => release.line === line);
  if (!release) {
    return { ok: false, summary: `releases[] 中不存在行 ${line}` };
  }
  // 没写 release 的条目按所属里程碑落到对应的行（releases[].milestone）
  const requirements = (manifest.requirements ?? []).filter(
    (requirement) =>
      requirement.release === line ||
      (requirement.release === undefined && requirement.milestone === release.milestone),
  );
  if (requirements.length === 0) {
    // fail closed：没有条目就无法判定就绪度（行号写错也不能放行）
    return { ok: false, summary: `行 ${line} 没有挂任何 PRD 条目（无法判定就绪度）` };
  }
  const open = requirements.filter((requirement) => !DONE_STATUSES.has(requirement.status));
  const deferred = requirements.filter((requirement) => requirement.status === "deferred" && !(requirement.deferredReason ?? "").trim());
  if (open.length > 0 || deferred.length > 0) {
    const names = [...open.map((r) => `${r.id}:${r.status}`), ...deferred.map((r) => `${r.id}:deferred 缺原因`)];
    return { ok: false, summary: `行 ${line} 未就绪：${names.join(", ")}` };
  }
  return {
    ok: true,
    summary: `行 ${line} 就绪：${requirements.length} 条（implemented ${requirements.length - deferred.length}，deferred ${deferred.length}）`,
  };
}

function main() {
  const args = process.argv.slice(2);
  const line = args.includes("--line") ? args[args.indexOf("--line") + 1] : undefined;
  if (!line) {
    console.error("用法：check-release-readiness.mjs --line <major.minor>");
    return 2;
  }
  const manifestPath = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."), "docs/specs/requirements.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const result = assessLine(manifest, line);
  if (!result.ok) {
    console.error(`release-readiness check failed: ${result.summary}`);
    return 1;
  }
  console.log(`release-readiness check passed: ${result.summary}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
