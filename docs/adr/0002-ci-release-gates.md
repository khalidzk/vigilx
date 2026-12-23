# ADR-0002 · CI 与发布门禁

> 状态：已接受（2026-12-22，门禁 A 批准）  
> 日期：2026-12-22  
> 影响：PR required checks、Windows 原生 E2E、release gate

## 1. 背景

现有三个 workflow 只解决了“跑什么”的设计，还没有形成可配置为 branch protection required check 的聚合门禁；Windows 原生 E2E 也没有强制出现在 PR 上。发布流水线还缺少“CI/E2E 已通过才允许打包”的 gate。

## 2. 决策

1. `ci.yml` 增加聚合 `gate` job，作为 branch protection 的唯一 required check 汇总点。
2. CI 必须运行环境护栏和 PRD 契约门禁。
3. PR 阶段保留 browser E2E；合并前必须运行 Windows native E2E。
4. `e2e-native.yml` 在 PR 上只跑 Windows；main/manual 可扩展 Linux。
5. CI 增加 Windows bundle smoke 和体积报告；M0 只报告，后续按里程碑强制。
6. Release 增加前置 release gate：tag 指向的 commit 必须是 main 可达，且该 commit 的 CI conclusion 为 success。
7. Release 使用受保护 environment `release`，desktop/checksums 打包作业挂载该 environment。
8. M0 阶段 Android 发布作业默认禁用，启用必须由仓库 variable 显式控制并更新 ADR。

## 3. required checks

| check | 用途 |
|---|---|
| `CI / gate` | 汇总所有 CI job，作为 PR 唯一入口 required check。 |
| `E2E (native) / windows-native` | 合并前 Windows 原生流程测试。 |

## 4. release gate 规则

1. tag 必须匹配受控语义版本：`v0.0.0` 或 `v0.0.0-<prerelease>`。
2. tag 必须等于 `v<tauri.conf.json version>`。
3. tag commit 必须可达 `origin/main`。
4. tag commit 的最新 CI run 必须存在且 `conclusion == success`。
5. release jobs 使用 `environment: release`，由 GitHub environment protection 强制人工批准。
6. 发布产物必须先构建、过 size gate，再上传草稿 Release。

## 5. 后果

- 单个 job 失败会让 aggregate gate 变红，降低 branch protection 配置成本。
- Windows 是 M0 主验证平台；Linux native 不阻塞 PR。
- Release 无法绕过 CI/合并红线直接打包。
- Android 只能在维护者显式启用后进入发布矩阵。
