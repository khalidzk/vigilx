---
name: vigilx-monitor-script
description: VigilX 零 Agent 监控采集脚本 collect.sh 的协议（docs/testing.md §12）、降级规则、跨发行版坑（awk %d 溢出、cpuinfo TAB）、fixture 流程与 parser 契约。改 collect.sh、parser 或 fixtures 前必读；协议任何变更都是 spec 变更。
---

# 监控采集协议（collect.sh ↔ parser）

## 契约
- 文件：`src-tauri/resources/monitor/collect.sh`（POSIX sh，busybox 兼容）→ `src-tauri/src/monitor/parser.rs`；协议正文在 `docs/testing.md` §12。
- 字段：`uptime` `boot` `cpu_model` `cpu_cores` `mem_total` `mem_used` `load1` `df:<mount>=total,used` `net:<iface>=rx,tx` `ports:<port>=proc` `svc_failed:<unit>=failed` `proc_top:<pid>=cpu,mem,cmd` `degraded=<probe>`。
- 单位：秒 / 字节 / 百分比；空结果 ≠ 降级（有工具但无数据不输出 `degraded`）。

## 改脚本的流程
1. 改 `collect.sh`；核心字段（`uptime cpu_cores mem_total mem_used load1`）不可移除。
2. 五容器实机采集并让 parser 解析：`docker run --rm -v "$PWD/src-tauri/resources/monitor:/monitor:ro" <image> sh /monitor/collect.sh > .ci-out/monitor/<name>.txt`，然后 `VIGILX_MONITOR_FIXTURES=.ci-out/monitor cargo test --all-features monitor_fixtures`（Windows 用 `$env:VIGILX_MONITOR_FIXTURES`）。
3. 更新 `src-tauri/tests/fixtures/monitor/*.txt`（脱敏录制）与 `docs/testing.md` §12（新增字段 = 协议变更 = spec 变更）。

## 已踩坑
- busybox awk / mawk 的 `%d` 是 32 位：`mem_total`、`df` 字节数溢出为负或截成 2147483647 → 一律 `%.0f`。
- `/proc/cpuinfo` 的 `model name` 与冒号间可能是 TAB（WSL2）→ 用正则 `^model name[ \t]*:`，不要 `-F': '`。
- 容器里 `systemctl` 不存在、`ps -o` 不存在 → `degraded=services/processes` 是正常输出，不是错误。
- `df -P` 的挂载点可能含空格 → 用 `sub(/^[^ ]+ +[^ ]+ +[^ ]+ +[^ ]+ +[^ ]+ /, "", mount)`。
