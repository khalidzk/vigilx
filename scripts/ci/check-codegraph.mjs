#!/usr/bin/env node
// 红线：CodeGraph 索引必须与代码同步，不得凭过期索引下结论。
// --sync：先 `codegraph sync .` 再校验（pre-commit / pre-push 用）。
// 未安装 CLI（CI / 其他机器）时放行并提示——索引是本机资产，不是 CI 产物。
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

function runCodeGraph(args) {
  try {
    return {
      ok: true,
      stdout: execFileSync("codegraph", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" }),
    };
  } catch (error) {
    return { ok: false, stdout: String(error.stdout ?? ""), stderr: String(error.stderr ?? ""), error };
  }
}

export function assessStatus(json) {
  const status = JSON.parse(json);
  const pending = status.pendingChanges ?? { added: 0, modified: 0, removed: 0 };
  const index = status.index ?? {};
  const reasons = [];
  if (pending.added + pending.modified + pending.removed > 0) {
    reasons.push("pendingChanges");
  }
  if (status.worktreeMismatch !== null) {
    reasons.push("worktreeMismatch");
  }
  if (status.rebuildInProgress) {
    reasons.push("rebuildInProgress");
  }
  if (status.reindexRecommended) {
    reasons.push("reindexRecommended");
  }
  if (index.state !== "complete") {
    reasons.push(`state:${index.state ?? "missing"}`);
  }
  if ((index.pendingRefs ?? 0) > 0) {
    reasons.push("pendingRefs");
  }
  if ((index.filesNeedingReindex ?? 0) > 0) {
    reasons.push("filesNeedingReindex");
  }
  if ((status.filesWithParseErrors ?? 0) > 0) {
    reasons.push("filesWithParseErrors");
  }
  if ((status.filesOverSizeLimit ?? 0) > 0) {
    reasons.push("filesOverSizeLimit");
  }
  if (
    typeof index.builtWithExtractionVersion === "number" &&
    typeof index.currentExtractionVersion === "number" &&
    index.builtWithExtractionVersion !== index.currentExtractionVersion
  ) {
    reasons.push("extractionVersion");
  }
  if (index.frameworksChangedSinceIndex !== null && index.frameworksChangedSinceIndex !== undefined) {
    reasons.push("frameworksChangedSinceIndex");
  }
  return {
    stale: reasons.length > 0,
    reasons,
    pending,
    files: status.fileCount,
    nodes: status.nodeCount,
    edges: status.edgeCount,
  };
}

function main() {
  const args = process.argv.slice(2);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  process.chdir(repoRoot);
  const probe = runCodeGraph(["--version"]);
  if (!probe.ok) {
    console.log("check-codegraph: 未安装 codegraph CLI，跳过（本机索引非 CI 要求）");
    return 0;
  }
  if (!args.includes("--check-only")) {
    const sync = runCodeGraph(["sync", "."]);
    if (!sync.ok) {
      // MCP 服务常驻时会持有索引锁并自行同步；此时以只读 status 为准，不强求 CLI sync。
      console.log("check-codegraph: sync 未获取锁（CodeGraph MCP 服务在线时属正常），改用只读 status 校验");
    }
  }
  const status = runCodeGraph(["status", ".", "--json"]);
  if (!status.ok) {
    console.error(`check-codegraph: status 失败：${status.stderr || status.error.message}`);
    return 1;
  }
  let assessment;
  try {
    assessment = assessStatus(status.stdout);
  } catch (error) {
    console.error(`check-codegraph: status 输出不是 JSON（${error.message}）`);
    return 1;
  }
  if (assessment.stale) {
    console.error(
      `check-codegraph: 索引过期 ${assessment.reasons.join(", ")} pending=${JSON.stringify(assessment.pending)}；运行 codegraph sync .；若提示重建则运行 codegraph index .`,
    );
    return 1;
  }
  console.log(`check-codegraph passed (${assessment.files} files / ${assessment.nodes} nodes / ${assessment.edges} edges)`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
