#!/usr/bin/env node
// PR 追溯门禁：正文必须含至少一个 PRD/NFR ID 与追溯表行（| PRD-… |）。
const body = process.env.PR_BODY ?? "";
const hasId = /(?:PRD|NFR)-[A-Z0-9]+-\d{3}/.test(body);
const hasTable = /^\s*\|\s*(?:PRD|NFR)-/m.test(body);
if (!body.trim()) {
  console.log("check-pr-trace passed（本地模式：未提供 PR_BODY）");
  process.exit(0);
}
if (hasId && hasTable) {
  console.log("check-pr-trace passed");
  process.exit(0);
}
console.error("check-pr-trace failed: 正文缺少 PRD ID 或追溯表（模板里的 PRD 追溯表必须填写）");
process.exit(1);
