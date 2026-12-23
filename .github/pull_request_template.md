# 摘要

<!-- 一段话说清用户价值、范围和不做的事情。 -->

标题用 Conventional Commits：`feat(terminal): 多会话分屏` / `fix(ci): …` / `docs: …`（≤ 72 字符，中英皆可）。请打类型标签（feature / bug / ai / rdp / sync / ci / docs / build / release）并挂 Milestone，Release Notes 按标签归类。

## 贡献者路径（二选一）

- **内部 PR**（维护者 / 协作者，或带 `internal` 标签）：必须填写下方「PRD 追溯表」。
- **外部 PR**：先读 `docs/contributors.md`，勾选下方「先查伤害」清单（PRD 在本地，不进仓库，无需引用）。

## PRD 追溯表（内部 PR 必填）

| PRD ID | Spec | Plan | Test | Code | Verification |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

## 先查伤害（外部 PR 必填，见 `docs/contributors.md`）

- [ ] 本 PR 不修改 `.github/`、发布脚本或 Dockerfile（如需，已在摘要中说明）。
- [ ] 不新增网络地址 / 上传 / 遥测，不外传凭据、令牌、Cookie 或文件。
- [ ] 不读取或写入目标之外的凭据文件、钥匙串或配置。
- [ ] 不新增依赖、二进制、混淆 / 编码产物或运行时拼出来的代码。

## 变更类型

- [ ] 新功能
- [ ] 缺陷修复
- [ ] 测试
- [ ] CI / 发布
- [ ] 文档
- [ ] 重构（无行为变化）

## 验证记录（在哪个 head 跑了什么；没跑的明确写"没跑"）

```text
评审 / 测试的 head：
跑了的命令与关键输出：
没跑的 / 原因：
```

## 合并检查

- [ ] 涉及的 PRD 条目已在 `docs/specs/requirements.json` 更新状态（implemented 带 tests / code / evidence，或 deferred 带原因）。
- [ ] 没有新增 `#[ignore]` / `.skip` / `describe.skip`。
- [ ] 没有真实密钥、令牌、私钥、连接串或生产数据。
- [ ] 没有真实远程主机交互。
- [ ] 代码、PRD、spec、plan 不冲突。
- [ ] 独立评审无阻塞项。
- [ ] Windows native E2E 通过。
- [ ] CI required checks 全绿。
