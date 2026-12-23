#!/usr/bin/env node
// 工作流加固检查：顶层 permissions、触发器信任级别、action SHA 钉死、run 插值
//（docs/ci-release.md §5）。YAML 语法本身由 js-yaml 加载失败即报错。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const FORBIDDEN_TRIGGERS = new Set(["pull_request_target"]);
const WORKFLOW_RUN_GUARD_FRAGMENTS = [
  "github.event.workflow_run.head_repository.full_name == github.repository",
  "github.event.workflow_run.head_branch == 'main'",
  "github.event.workflow_run.conclusion == 'success'",
];
const SHA_PATTERN = /@[0-9a-f]{40}$/;
const INTERPOLATION_PATTERN = /\$\{\{\s*(github\.event\.|inputs\.|github\.head_ref)/;

function* walkSteps(node, path = []) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const [index, item] of node.entries()) {
      yield* walkSteps(item, [...path, index]);
    }
    return;
  }
  if (typeof node.uses === "string") {
    yield { kind: "uses", value: node.uses, path };
  }
  if (typeof node.run === "string") {
    yield { kind: "run", value: node.run, path };
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") {
      yield* walkSteps(value, path);
    }
  }
}

export function lintWorkflowDocument(document, fileName) {
  const issues = [];
  if (!document || typeof document !== "object") {
    issues.push({ file: fileName, rule: "yaml", message: "文档不是映射" });
    return issues;
  }
  const permissions = document.permissions;
  if (permissions !== undefined && !(typeof permissions === "object" && permissions !== null && Object.keys(permissions).length === 0 && !Array.isArray(permissions))) {
    issues.push({ file: fileName, rule: "permissions", message: `顶层 permissions 必须为空对象，当前为 ${JSON.stringify(permissions)}` });
  } else if (permissions === undefined) {
    issues.push({ file: fileName, rule: "permissions", message: "缺少顶层 permissions: {}" });
  }
  const triggers = document.on ?? document[true];
  const triggerNames = triggers === undefined ? [] : Object.keys(typeof triggers === "string" ? { [triggers]: null } : triggers);
  for (const trigger of triggerNames) {
    if (FORBIDDEN_TRIGGERS.has(trigger)) {
      issues.push({ file: fileName, rule: "trigger", message: `禁止使用 ${trigger} 触发器` });
    }
    if (trigger === "workflow_run") {
      const jobs = Object.entries(document.jobs ?? {});
      if (jobs.length === 0) {
        issues.push({ file: fileName, rule: "workflow-run-guard", message: "workflow_run 触发必须有 job" });
      }
      let guarded = 0;
      for (const [jobName, job] of jobs) {
        // 有 needs 的 job 继承上游守卫；只有入口 job（无 needs）必须自带完整守卫。
        const needs = Array.isArray(job?.needs) ? job.needs.length : job?.needs ? 1 : 0;
        if (needs > 0) continue;
        const condition = typeof job?.if === "string" ? job.if : "";
        if (WORKFLOW_RUN_GUARD_FRAGMENTS.every((fragment) => condition.includes(fragment))) guarded += 1;
        for (const fragment of WORKFLOW_RUN_GUARD_FRAGMENTS) {
          if (!condition.includes(fragment)) {
            issues.push({ file: fileName, rule: "workflow-run-guard", message: `${jobName}: workflow_run 缺少守卫片段 ${fragment}` });
          }
        }
      }
      if (guarded === 0) {
        issues.push({ file: fileName, rule: "workflow-run-guard", message: "workflow_run 没有任何入口 job 带完整守卫" });
      }
    }
  }
  const jobs = document.jobs ?? {};
  for (const [jobName, job] of Object.entries(jobs)) {
    if (!job || typeof job !== "object") continue;
    for (const step of walkSteps(job, [jobName])) {
      if (step.kind === "uses" && !step.value.startsWith("./") && !SHA_PATTERN.test(step.value)) {
        issues.push({ file: fileName, rule: "action-sha", message: `${jobName}: action 未钉 40 位 SHA：${step.value}` });
      }
      if (step.kind === "run" && INTERPOLATION_PATTERN.test(step.value)) {
        issues.push({ file: fileName, rule: "run-interpolation", message: `${jobName}: run 中直接插值可控输入，必须经 env 传递` });
      }
    }
  }
  return issues;
}

export function lintWorkflowDirectory(directory) {
  const issues = [];
  for (const entry of readdirSync(directory)) {
    if (!entry.endsWith(".yml") && !entry.endsWith(".yaml")) continue;
    const path = join(directory, entry);
    let document;
    try {
      document = loadYaml(readFileSync(path, "utf8"));
    } catch (error) {
      issues.push({ file: entry, rule: "yaml", message: `YAML 解析失败：${error.message}` });
      continue;
    }
    issues.push(...lintWorkflowDocument(document, entry));
  }
  const actionsDirectory = join(directory, "..", "actions");
  if (existsSync(actionsDirectory)) {
    for (const entry of readdirSync(actionsDirectory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const actionPath = join(actionsDirectory, entry.name, "action.yml");
      if (!existsSync(actionPath)) continue;
      const document = loadYaml(readFileSync(actionPath, "utf8"));
      for (const step of walkSteps(document.runs?.steps ?? [])) {
        if (step.kind === "uses" && !step.value.startsWith("./") && !SHA_PATTERN.test(step.value)) {
          issues.push({ file: `actions/${entry.name}/action.yml`, rule: "action-sha", message: `action 未钉 40 位 SHA：${step.value}` });
        }
        if (step.kind === "run" && INTERPOLATION_PATTERN.test(step.value)) {
          issues.push({ file: `actions/${entry.name}/action.yml`, rule: "run-interpolation", message: `action: run 中直接插值可控输入，必须经 env 传递` });
        }
      }
    }
  }
  return issues;
}

function main() {
  const workflowDir = fileURLToPath(new URL("../../.github/workflows", import.meta.url));
  const issues = lintWorkflowDirectory(workflowDir);
  if (issues.length === 0) {
    console.log("workflow hardening check passed");
    return 0;
  }
  console.error(`workflow hardening check failed: ${issues.length} issue(s)`);
  for (const issue of issues) {
    console.error(`  ${issue.file} [${issue.rule}] ${issue.message}`);
  }
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
