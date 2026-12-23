#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const SKILLS_CLI_VERSION = "1.12.1";
const MINIMUM_NODE_VERSION = [22, 20, 0];

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const lockfilePath = path.join(repositoryRoot, "skills-lock.json");

function parseVersion(version) {
  return version.split(".").map((part) => Number.parseInt(part, 10));
}

const nodeVersion = parseVersion(process.versions.node);
const isSupportedNode = MINIMUM_NODE_VERSION.every(
  (part, index) => nodeVersion[index] >= part,
);

if (!isSupportedNode) {
  console.error(
    `Node.js >= ${MINIMUM_NODE_VERSION.join(".")} is required; found ${process.versions.node}.`,
  );
  process.exit(1);
}

if (!existsSync(lockfilePath)) {
  console.error("skills-lock.json was not found at the repository root.");
  process.exit(1);
}

process.env.DISABLE_TELEMETRY = "1";
process.env.DO_NOT_TRACK = "1";

const command = "npx";
const args = [
  "-y",
  `skills@${SKILLS_CLI_VERSION}`,
  "install",
  "--frozen-lockfile",
  "-a",
  "codex",
  "-a",
  "claude-code",
  "--no-telemetry",
];

const result = spawnSync(command, args, {
  cwd: repositoryRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
});

process.exit(result.status ?? 1);
