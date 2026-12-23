#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

function listGitFiles() {
  const output = execFileSync(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
    ],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return output.split("\0").filter(Boolean);
}

function isIgnored(relativePath) {
  try {
    execFileSync("git", ["check-ignore", "-q", relativePath], {
      cwd: repositoryRoot,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

const SECRET_PATTERNS = [
  [
    /AKIA[0-9A-Z]{16}/,
    "AWS access key id",
  ],
  [
    /ghp_[A-Za-z0-9_]{36,}/,
    "GitHub personal access token",
  ],
  [
    /github_pat_[A-Za-z0-9_]{22,}/,
    "GitHub fine-grained token",
  ],
  [
    /sk-[A-Za-z0-9]{20,}/,
    "OpenAI-style secret key",
  ],
  [
    /xox[baprs]-[A-Za-z0-9-]{10,}/,
    "Slack token",
  ],
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    "PEM private key",
  ],
  [
    /(?:^|\n)\s*(?:export\s+)?(?:api[_-]?key|secret|token|private[_-]?key)\s*[:=]\s*["'][^"']{8,}["']/i,
    "assigned secret-like value",
  ],
  [
    /(?:^|\n)\s*(?:export\s+)?password\s*[:=]\s*["'][^"']{8,}["']/i,
    "assigned password-like value",
  ],
  [
    /bearer\s+[A-Za-z0-9._-]{20,}/i,
    "bearer credential",
  ],
  [
    /(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis|amqp):\/\/[^'"\s]+:[^'"\s]+@/,
    "connection string with credentials",
  ],
];

const files = listGitFiles();
const trackedEnvFiles = files.filter(
  (file) =>
    path.basename(file).startsWith(".env") &&
    path.basename(file) !== ".env.example",
);

const violations = [];

for (const file of trackedEnvFiles) {
  violations.push(`${file}: environment file must not be tracked or added`);
}

const exampleRelativePath = ".env.example";
const examplePath = path.join(repositoryRoot, exampleRelativePath);

if (!statSync(examplePath, { throwIfNoEntry: false })) {
  violations.push(`${exampleRelativePath}: missing .env.example template`);
} else {
  const exampleContent = readFileSync(examplePath, "utf8");
  for (const [pattern, label] of SECRET_PATTERNS) {
    if (pattern.test(exampleContent)) {
      violations.push(
        `${exampleRelativePath}: possible ${label}; use a placeholder instead`,
      );
    }
  }
}

for (const relativeFile of files) {
  const filePath = path.join(repositoryRoot, relativeFile);
  if (!statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
    continue;
  }
  if (relativeFile.startsWith("docs/prd/")) {
    continue;
  }

  const content = readFileSync(filePath);
  if (content.includes(0)) {
    continue;
  }
  const text = content.toString("utf8");
  for (const [pattern, label] of SECRET_PATTERNS) {
    if (pattern.test(text)) {
      violations.push(`${relativeFile}: possible ${label}`);
      break;
    }
  }
}

for (const candidate of [".env", ".env.local", ".env.development.local"]) {
  if (!isIgnored(candidate)) {
    violations.push(`${candidate}: must be ignored by .gitignore`);
  }
}

if (violations.length > 0) {
  console.error("Environment guard failed:");
  for (const violation of violations) {
    console.error(`- ${violation}`);
  }
  process.exit(1);
}

console.log("Environment guard passed.");
