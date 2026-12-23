// PR 上下文预检的纯逻辑（无副作用，测试与 CLI 共用；CLI 壳在 pr-preflight.mjs）。
import { validatePrTitle } from "../ci/check-pr-title.mjs";
import { validatePrTrace } from "../ci/check-pr-trace.mjs";
import { findSensitiveFiles } from "../ci/check-security-review.mjs";

export function evaluatePreflight({ title, body, association, labels, changedFiles }) {
  const normalizedLabels = labels.map((label) => label.toLowerCase());
  const failures = [];
  const titleResult = validatePrTitle(title);
  if (!titleResult.ok) failures.push({ gate: "pr-title", reason: titleResult.reason });
  const traceResult = validatePrTrace({ body, association, labels: normalizedLabels });
  if (!traceResult.ok) failures.push({ gate: "pr-trace", reason: traceResult.reason });
  const sensitive = findSensitiveFiles(changedFiles);
  if (sensitive.length > 0 && !normalizedLabels.includes("security-reviewed")) {
    failures.push({
      gate: "security-review",
      reason: `触及敏感模块但 PR 缺 security-reviewed 标签：${sensitive.slice(0, 5).join(", ")}${sensitive.length > 5 ? " …" : ""}`,
    });
  }
  return { ok: failures.length === 0, failures, sensitive };
}
