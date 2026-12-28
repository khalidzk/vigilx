# M1 需求对账记录

> 日期：2026-12-26  
> 对象：`docs/specs/requirements.json`  
> 范围：M1 全部需求与 NFR；只校准状态、证据和追溯锚点，不改功能代码。

## 1. 结论

- M1 共 35 条：`implemented=13`、`in_progress=16`、`pending=6`。
- 本次修正 18 条：把已有代码与测试支撑的能力从 `pending` 回填为 `implemented` 或 `in_progress`；对未达验收的条目保留 `in_progress` 并写明剩余范围。
- 未改任何功能代码、测试断言或 PRD 验收标准。
- `node scripts/ci/check-prd-sync.mjs` 通过（89 requirements）。

## 2. 状态变化

| ID | 原状态 | 新状态 | 依据与剩余 |
|---|---|---|---|
| NFR-ACC-001 | pending | in_progress | 主机树键盘操作、对话框语义、错误 alert、图标 aria-label 已有；缺全局焦点环/焦点陷阱和核心路径键盘 E2E。 |
| NFR-I18N-001 | in_progress | implemented | zh-CN/en-US 161 键一致；错误按 code 本地化；check-i18n 通过。 |
| NFR-OBS-001 | pending | in_progress | 错误码与审计不落敏感内容已有；缺诊断日志框架与结构化核心错误日志。 |
| NFR-PRIV-001 | pending | in_progress | 本地 SQLite/keyring/JSONL 已有；S3 未配置即关闭的证明随 M2 同步落地。 |
| NFR-PRIV-002 | pending | in_progress | 未发现遥测依赖；缺可执行的“无遥测依赖/无上报端点”门禁。 |
| NFR-REL-001 | pending | in_progress | keepalive 与断开状态已有；缺会话级重连与上下文恢复确认。 |
| NFR-SEC-001 | pending | implemented | 凭据只进 keyring，SQLite 只存 `credential_ref`；repository 测试断言 secret 不进数据行。 |
| NFR-SEC-002 | pending | implemented | 指纹变更阻断；跳板每跳独立校验；损坏 known_hosts 先隔离。 |
| NFR-SEC-003 | pending | in_progress | 危险命令确认与审计已有；缺清空防火墙/删表规则；批量默认拒绝随 M2 审批矩阵。 |
| PRD-HOST-002 | pending | implemented | 密码、私钥、SSH Agent 和 keyboard-interactive 均已实现并有集成测试。 |
| PRD-HOST-005 | pending | in_progress | 指纹变更已阻断并展示新旧指纹；缺 UI 内“明确接受新指纹后继续”。 |
| PRD-SET-001 | pending | in_progress | 设置 schema/service/storage 与入口基础已有；缺设置中心页面和保存反馈。 |
| PRD-SET-002 | in_progress | in_progress | 主题/终端配色/缩放/侧栏宽度已有；缺背景、透明度、面板停靠。 |
| PRD-SET-007 | in_progress | implemented | 自动跟随系统语言、双语全量、即时切换、缺失回退均有测试。 |
| PRD-TERM-001 | pending | implemented | WebGL 优先、失败回退内建渲染、状态可见；测试覆盖两条路径。 |
| PRD-TERM-002 | pending | in_progress | 两级 tab 外壳已有；缺多会话创建/切换/关闭与嵌套分屏。 |
| PRD-WORK-001 | pending | in_progress | 三栏外壳已有；缺文件树/AI 面板接入与隐藏恢复持久化。 |
| PRD-WORK-003 | pending | in_progress | 会话级队列、进度、取消、并发限制已有；缺全局中心、速度、失败原因、暂停/恢复/重试。 |

## 3. 仍未开始

- `PRD-MON-004` 历史数据：监控历史落 SQLite 与范围切换。
- `PRD-MON-005` 分组间隔：基础/GPU/进程/磁盘/系统信息分别配置并即时生效。
- `PRD-SET-004` 快捷键：录制、单项恢复、冲突提示。
- `PRD-SET-005` 诊断日志：本机可选、保留时长/大小限制、敏感内容禁止。
- `PRD-TERM-003` 广播输入：显式开启、同步输入标识、危险命令禁广播。
- `PRD-TERM-004` 搜索与链接：屏内搜索、URL 识别、键盘导航。

## 4. 建议下一步

1. **S4 收尾**：`PRD-SFTP-001`（断点续传、权限保留）+ `PRD-WORK-003`（全局传输中心）+ `PRD-AUD-001`（命令退出码/耗时）。
2. **S3 遗留**：`PRD-MON-004` + `PRD-MON-005`。
3. **S5**：`PRD-SET-001/002/004/005` + `NFR-ACC-001` + `NFR-PRIV-001/002`。
4. **S6**：macOS 双矩阵、Linux 更新器产物、Edge 路径守卫、性能补测、keyring 卸载评估、M1 release-readiness。

## 5. 验证

- `node scripts/ci/check-prd-sync.mjs`：89 requirements 通过。
- `node scripts/ci/check-agents-budget.mjs`：143 行通过。
- `node scripts/ci/check-forbidden-terms.mjs`：355 个可提交文件通过。
- `node scripts/ci/check-codegraph.mjs`：217 files / 2110 nodes / 5023 edges 通过。
- `git diff --check`：通过。
