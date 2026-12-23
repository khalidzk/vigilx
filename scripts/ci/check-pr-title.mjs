#!/usr/bin/env node
// PR 标题门禁：`[M1][PRD-TERM-002] terminal: 多会话与分屏`。CI 由 env 传入标题；本地无 env 时放行（提示）。
const title = process.env.PR_TITLE?.trim() ?? "";
const pattern = /^\[M\d\]\[(?:PRD|NFR)-[A-Z0-9]+-\d{3}\]\s+[a-z][a-z0-9-]*:\s+\S/;

if (!title) {
  console.log("check-pr-title passed（本地模式：未提供 PR_TITLE）");
  process.exit(0);
}
if (pattern.test(title)) {
  console.log(`check-pr-title passed: ${title}`);
  process.exit(0);
}
console.error(`check-pr-title failed: "${title}"`);
console.error('  需要形如 "[M1][PRD-TERM-002] terminal: 多会话与分屏"');
process.exit(1);
