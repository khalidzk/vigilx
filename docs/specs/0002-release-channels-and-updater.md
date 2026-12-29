# SPEC-0002 · 持续发版、双通道与更新器

> 状态：已接受（2026-12-22，用户批准"按推荐的来"+ 持续发版与更新挂钩指令）  
> 日期：2026-12-22  
> 承接 PRD：PRD-SET-006（更新管理）、PRD-REL-001（持续发版）、PRD-REL-002（晋升门禁）、PRD-REL-003（更新通道与签名）  
> ADR：ADR-0003

## 1. 目标

- main 每次 CI 全绿合入后，自动产出 `v0.<行>.<构建号>` 的三平台 Edge 构建（Pre-release）并写入 `channels/daily.json`。
- 手动晋升为 Stable（翻 Latest、写 `channels/stable.json`），晋升门禁见 ADR-0003 §2.3。
- App 内更新检测与安装走同一通道文件，更新包必须通过 minisign 签名校验；自动更新可关闭。
- `requirements.json` 以"行"（0.1 / 0.2 …）组织版本，与里程碑、PRD 状态联动。

## 2. 非目标

- 自研更新协议 / delta 包（P2）。
- 更新管理 UI（通道切换、重启提示）→ M2 的 PRD-SET-006 界面任务；本轮只提供 Rust 模块、IPC 与类型化前端客户端。
- 中英双语 notes 的 AI 生成。

## 3. 接口

### 3.1 通道文件（`channels` 分支）

```json
{
  "version": "0.1.12",
  "notes": "VigilX v0.1.12",
  "pub_date": "2026-12-22T12:00:00Z",
  "platforms": {
    "windows-x86_64": { "signature": "<.sig 内容>", "url": "https://github.com/khalidzk/vigilx/releases/download/v0.1.12/VigilX_0.1.12_x64-setup.exe" },
    // bundler 原名 VigilX.app.tar.gz 无版本/架构；build-release 上传前重命名为 V_<ver>_<arch>.app.tar.gz。
    "darwin-aarch64": { "signature": "…", "url": "…/VigilX_0.1.12_aarch64.app.tar.gz" },
    "darwin-x86_64":  { "signature": "…", "url": "…/VigilX_0.1.12_x64.app.tar.gz" },
    "linux-x86_64":   { "signature": "…", "url": "…/VigilX_0.1.12_amd64.AppImage" }
  }
}
```

生产脚本：`scripts/ci/release-channels.mjs --version --tag --release-url-base --assets <manifest.json> --notes --out daily.json`。

### 3.2 Rust 模块 `src-tauri/src/updater/`

- `channel_endpoint(channel) -> Url`：`https://raw.githubusercontent.com/khalidzk/vigilx/channels/<daily|stable>.json`。
- command `check_for_updates(channel)` → `UpdateInfo { channel, currentVersion, available, version, notes }`。
- command `install_update(channel)`：下载（进度事件 `updater://progress`）+ 安装 + 重启（`tauri-plugin-process`）。
- 签名校验由插件强制（pubkey 配置）；pubkey 为空时 command 返回 `VigilxError::Config`。

### 3.3 CI 脚本

- `check-version-sync.mjs`：三处版本一致且为合法 SemVer；输出当前行（major.minor）。
- `check-release-readiness.mjs --line 0.1`：该行 PRD 条目全部 `implemented` / `deferred`（带原因）；releases[] 存在该行。
- `release-notes.mjs`：由"亮点输入 + 实际 asset 清单 + generate-notes 结果"拼装 notes。
- `release-channels.mjs`：按 §3.1 生成通道 JSON。

## 4. 验收（与测试层级）

| PRD ID | 验收 | 层级 | 测试 / 命令 |
|---|---|---|---|
| PRD-REL-001 | main 合入后自动出现 `v0.1.<n>` Pre-release；三平台 asset + `.sig` 齐全 | 流程 | release-edge 首跑 + `gh release view` |
| PRD-REL-002 | 行内 PRD 未完成时 promote 以退出码 1 失败 | 流程 | `check-release-readiness` 单测 + 演练 |
| PRD-REL-003 | 通道 JSON 合法且 URL / 签名一一对应 | 脚本 | `release-channels` 单测 |
| PRD-SET-006 | 更新包签名校验由插件强制；`pubkey` 为空时命令报 Config 错 | 单元 | `updater` 模块单测 |
| PRD-M0-008 | 三条以上 workflow YAML + 加固检查通过 | 脚本 | `check-workflows` |

## 5. 风险

- GitHub raw 的 CDN 延迟（≤ 5 分钟）→ 更新器轮询频率 6 小时起步，可接受。
- 未签名更新包 = 供应链风险 → Edge 构建在缺密钥时硬失败。
