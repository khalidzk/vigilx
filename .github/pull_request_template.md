# 摘要

<!-- 一段话说清用户价值、范围和不做的事情。 -->

标题约定：`[M<n>][PRD-XXX-000] 模块: 做了什么`；请打类型标签（feature / bug / ai / rdp / sync / ci / docs）并挂 Milestone，标题会进入自动生成的 Release Notes。

## PRD 追溯表

| PRD ID | Spec | Plan | Test | Code | Verification |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

## 变更类型

- [ ] 新功能
- [ ] 缺陷修复
- [ ] 测试
- [ ] CI / 发布
- [ ] 文档
- [ ] 重构（无行为变化）

## 验证

```text
node scripts/ci/check-env.mjs
node scripts/ci/check-prd-sync.mjs
pnpm install --frozen-lockfile
pnpm ts:check
pnpm lint
pnpm test:coverage
pnpm build
pnpm e2e:browser
cd src-tauri && cargo fmt --all --check && cargo clippy --all-targets --all-features -- -D warnings && cargo test --all-features
```

请粘贴实际命令与关键结果；M0 后还必须粘贴 Windows native E2E 和体积结果。

## 合并检查

- [ ] 涉及的 PRD 条目已在 `docs/specs/requirements.json` 更新状态（implemented 带 tests / code / evidence，或 deferred 带原因）。
- [ ] 没有新增 `#[ignore]` / `.skip` / `describe.skip`。
- [ ] 没有真实密钥、令牌、私钥、连接串或生产数据。
- [ ] 没有真实远程主机交互。
- [ ] 代码、PRD、spec、plan 不冲突。
- [ ] 独立评审无阻塞项。
- [ ] Windows native E2E 通过。
- [ ] CI required checks 全绿。
