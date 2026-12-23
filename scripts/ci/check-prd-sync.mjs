#!/usr/bin/env node
// PRD 契约门禁：manifest 与 spec / plan / PRD 的强一致性。
// 版本以"行"（0.1 / 0.2 …）组织（ADR-0003）；状态含 implemented / deferred 证据规则。
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { execFileSync } from "node:child_process";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifestPath = path.join(repositoryRoot, "docs/specs/requirements.json");
const prdPath = path.join(repositoryRoot, "docs/prd/vigilx-prd.html");

export const idPattern = /^(?:PRD|NFR)-[A-Z0-9]+-\d{3}$/;
export const linePattern = /^\d+\.\d+$/;
export const allowedStatuses = new Set([
  "pending",
  "planned",
  "in_progress",
  "implemented",
  "deferred",
  "deprecated",
]);
export const allowedPriorities = new Set(["P0", "P1", "P2"]);
export const allowedMilestones = new Set(["M0", "M1", "M2", "M3", "M4"]);
export const allowedReleaseStatuses = new Set(["planned", "in_progress", "released", "superseded"]);
const activeStatuses = new Set(["planned", "in_progress", "implemented"]);

export function validateManifest(manifest, options = {}) {
  const violations = [];
  const fileExists = options.fileExists ?? (() => true);
  const anchorsExist = (entry) => {
    for (const anchor of [...(entry.code ?? []), ...(entry.tests ?? [])]) {
      const match = typeof anchor === "string"
        ? anchor.match(/^([^\s(]+\.(?:rs|tsx|ts|json|mjs|cjs|js|sh|yml|yaml|md|ps1|toml))(?![A-Za-z0-9])/)
        : null;
      if (match && !fileExists(match[1])) {
        violations.push(`${entry.id}: 追溯锚点指向不存在的文件 ${match[1]}`);
      }
    }
  };

  if (manifest.version !== 1) {
    violations.push("docs/specs/requirements.json: version must be 1");
  }
  if (manifest.source !== "docs/prd/vigilx-prd.html") {
    violations.push("docs/specs/requirements.json: source must be docs/prd/vigilx-prd.html");
  }

  const requirements = Array.isArray(manifest.requirements) ? manifest.requirements : [];
  if (requirements.length === 0) {
    violations.push("docs/specs/requirements.json: requirements is empty");
  }

  const releases = Array.isArray(manifest.releases) ? manifest.releases : [];
  const releaseLines = new Set();
  for (const [index, release] of releases.entries()) {
    const label = `releases[${index}]`;
    if (typeof release.line !== "string" || !linePattern.test(release.line)) {
      violations.push(`${label}: line must be "<major>.<minor>"`);
    } else if (releaseLines.has(release.line)) {
      violations.push(`${label}: duplicate release line ${release.line}`);
    }
    releaseLines.add(release.line);
    if (!allowedMilestones.has(release.milestone)) {
      violations.push(`${label}: milestone must be one of ${[...allowedMilestones].join(", ")}`);
    }
    if (!allowedReleaseStatuses.has(release.status)) {
      violations.push(`${label}: status must be one of ${[...allowedReleaseStatuses].join(", ")}`);
    }
  }

  const ids = new Set();
  for (const [index, requirement] of requirements.entries()) {
    const label = `requirements[${index}]`;
    const id = requirement?.id;
    if (typeof id !== "string" || !idPattern.test(id)) {
      violations.push(`${label}: invalid requirement id "${id ?? ""}"`);
      continue;
    }
    if (ids.has(id)) violations.push(`${id}: duplicate id`);
    ids.add(id);

    if (typeof requirement.title !== "string" || requirement.title.trim() === "") {
      violations.push(`${id}: title is required`);
    }
    if (!allowedPriorities.has(requirement.priority)) {
      violations.push(`${id}: priority must be one of ${[...allowedPriorities].join(", ")}`);
    }
    if (!allowedMilestones.has(requirement.milestone)) {
      violations.push(`${id}: milestone must be one of ${[...allowedMilestones].join(", ")}`);
    }
    if (typeof requirement.release === "string" && !releaseLines.has(requirement.release)) {
      violations.push(`${id}: release ${requirement.release} 不在 releases[] 的行清单里`);
    }
    if (!allowedStatuses.has(requirement.status)) {
      violations.push(`${id}: status must be one of ${[...allowedStatuses].join(", ")}`);
      continue;
    }

    const isActive = activeStatuses.has(requirement.status);
    if (isActive) {
      if (!requirement.spec || !fileExists(requirement.spec)) {
        violations.push(`${id}: active requirement must reference an existing spec`);
      }
      if (!requirement.plan || !fileExists(requirement.plan)) {
        violations.push(`${id}: active requirement must reference an existing plan`);
      }
      if (!Array.isArray(requirement.verification) || requirement.verification.length === 0) {
        violations.push(`${id}: active requirement must declare verification`);
      }
    }
    if (requirement.status === "implemented") {
      if (!Array.isArray(requirement.tests) || requirement.tests.length === 0) {
        violations.push(`${id}: implemented requirement must declare tests`);
      }
      if (!Array.isArray(requirement.code) || requirement.code.length === 0) {
        violations.push(`${id}: implemented requirement must reference code paths`);
      }
      if (!Array.isArray(requirement.evidence) || requirement.evidence.length === 0) {
        violations.push(`${id}: implemented requirement must record evidence (PR / run)`);
      }
      anchorsExist(requirement);
    }
    if (requirement.status === "deferred" && (!requirement.deferredReason || requirement.deferredReason.trim() === "")) {
      violations.push(`${id}: deferred requirement must explain deferredReason`);
    }
  }

  if (options.prdHtml !== undefined) {
    const prdRequirements = [...options.prdHtml.matchAll(
      /data-requirement="((?:PRD|NFR)-[A-Z0-9]+-\d{3})"(?:\s+data-milestone="(M\d)")?/g,
    )];
    const prd = new Map(prdRequirements.map(([, id, milestone]) => [id, milestone ?? null]));
    for (const [id, milestone] of prd) {
      if (!ids.has(id)) violations.push(`PRD contains ${id}, but manifest does not`);
      const requirement = requirements.find((entry) => entry?.id === id);
      if (requirement && milestone && requirement.milestone !== milestone) {
        violations.push(`${id}: PRD milestone ${milestone} differs from manifest ${requirement.milestone}`);
      }
    }
    for (const id of ids) {
      if (!prd.has(id)) violations.push(`manifest contains ${id}, but local PRD does not`);
    }
    if (prd.size !== prdRequirements.length) {
      violations.push("PRD contains duplicate data-requirement entries");
    }
  }

  return violations;
}

function runGit(args) {
  try {
    return execFileSync("git", args, { cwd: repositoryRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function isIgnored(relativePath) {
  try {
    execFileSync("git", ["check-ignore", "-q", relativePath], { cwd: repositoryRoot, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function main() {
  const violations = [];
  if (!existsSync(manifestPath)) {
    violations.push("docs/specs/requirements.json: manifest is required");
  } else {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (error) {
      violations.push(`docs/specs/requirements.json: invalid JSON (${error.message})`);
    }
    if (manifest) {
      const prdHtml = existsSync(prdPath) ? readFileSync(prdPath, "utf8") : undefined;
      violations.push(
        ...validateManifest(manifest, {
          prdHtml,
          fileExists: (relative) => existsSync(path.join(repositoryRoot, relative)),
        }),
      );
    }
  }
  const trackedPrdFiles = runGit(["ls-files", "--", "docs/prd"]);
  if (trackedPrdFiles) violations.push("docs/prd must not contain tracked files");
  if (!isIgnored("docs/prd/vigilx-prd.html")) violations.push("docs/prd/vigilx-prd.html must be ignored");

  if (violations.length > 0) {
    console.error("PRD contract check failed:");
    for (const violation of violations) console.error(`- ${violation}`);
    return 1;
  }
  console.log(
    prdPath && existsSync(prdPath)
      ? `PRD contract check passed (${JSON.parse(readFileSync(manifestPath, "utf8")).requirements.length} requirements).`
      : `PRD contract check passed (${JSON.parse(readFileSync(manifestPath, "utf8")).requirements.length} requirements; local PRD not present).`,
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
