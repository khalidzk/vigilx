#!/usr/bin/env node
// PR 追溯门禁（分内部 / 外部）：
// - 内部 PR（作者 OWNER / MEMBER / COLLABORATOR，或带 internal 标签）：正文必须含 PRD/NFR ID 与追溯表行（| PRD-… |）。
// - 外部 PR：PRD 在本地不进仓库，贡献者拿不到；改为必须勾选 docs/contributors.md 的「先查伤害」清单。
// - 依赖升级 PR（dependencies 标签，Dependabot）豁免：由维护者评审后合并。
// CI 由 env 传入 PR_BODY / PR_AUTHOR_ASSOCIATION / PR_LABELS；本地无 env 时放行（提示）。
import { fileURLToPath } from "node:url";

const INTERNAL_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const HARM_CHECK = /\[x\][^\n]*先查伤害/;

export function parseLabels(raw) {
  return (raw ?? "")
    .split(/\r?\n/)
    .map((label) => label.trim().toLowerCase())
    .filter(Boolean);
}

export function isInternalPr({ association = "", labels = [] }) {
  return INTERNAL_ASSOCIATIONS.has((association ?? "").toUpperCase()) || labels.includes("internal");
}

export function validatePrTrace({ title = "", body, association = "", labels = [] }) {
  const normalizedLabels = labels.map((label) => label.toLowerCase());
  if (normalizedLabels.includes("dependencies")) {
    return { ok: true, audience: "bot", reason: "依赖升级 PR 豁免追溯，由维护者评审后合并" };
  }
  if (!(body ?? "").trim()) {
    return { ok: false, audience: "unknown", reason: "正文为空：请按 PR 模板填写（内部 PR 填追溯表；外部 PR 勾选先查伤害清单）" };
  }
  // 内部 PR：只有 feat 需要 PRD/NFR ID；fix / ci / docs / chore / refactor 等无追溯要求（bug 的追溯对象是缺陷，不是 PRD）
  if (isInternalPr({ association, labels: normalizedLabels })) {
    if (!/^feat\b/.test((title ?? "").trim())) {
      return { ok: true, audience: "internal", reason: "非 feat 类型，无需 PRD 追溯" };
    }
    const hasId = /(?:PRD|NFR)-[A-Z0-9]+-\d{3}/.test(body);
    const hasTable = /^\s*\|\s*(?:PRD|NFR)-/m.test(body);
    // 红线只要求"关联到需求"：有 PRD/NFR ID 即通过；追溯表是推荐格式，缺了只提示不阻断
    //（2026-12-23：表格行强制把修复类 PR 也拦了，维护者判定过于严格）
    if (hasId) {
      return { ok: true, audience: "internal", reason: hasTable ? "" : "（建议补追溯表：| PRD-… | spec | plan | test | code | verification |）" };
    }
    return { ok: false, audience: "internal", reason: "内部 PR 正文必须写明关联的 PRD/NFR ID（如 PRD-M0-008）；纯 CI / 文档修复可打 external 标签豁免" };
  }
  if (HARM_CHECK.test(body)) return { ok: true, audience: "external", reason: "" };
  return { ok: false, audience: "external", reason: "外部 PR 需勾选「先查伤害」清单（docs/contributors.md），说明不改 .github/、不加依赖 / 遥测 / 凭据访问 / 二进制" };
}

function main() {
  const body = process.env.PR_BODY;
  if (body === undefined) {
    console.log("check-pr-trace passed（本地模式：未提供 PR_BODY）");
    return 0;
  }
  const result = validatePrTrace({
    title: process.env.PR_TITLE ?? "",
    body,
    association: process.env.PR_AUTHOR_ASSOCIATION ?? "",
    labels: parseLabels(process.env.PR_LABELS),
  });
  if (!result.ok) {
    console.error(`check-pr-trace failed: ${result.reason}`);
    return 1;
  }
  console.log(`check-pr-trace passed${result.reason ? `（${result.reason}）` : ""}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
