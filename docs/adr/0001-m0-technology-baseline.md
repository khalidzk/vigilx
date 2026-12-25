# ADR-0001 · M0 技术基线

> 状态：已接受（2026-12-22，门禁 A 批准）  
> 日期：2026-12-22  
> 影响：M0 Windows 验证；后续移动端与 RDP/S3 扩展

## 1. 背景

PRD v0.4 确认 M0 只验证 Windows 桌面的 SSH 工作台基础路径，同时要求核心层保持移动可移植，并为 RDP/S3 预留 adapter 边界。

## 2. 决策

1. 桌面壳使用 Tauri v2；前端使用 SolidJS 2 + TypeScript + Vite 8。Solid 2 工具链固定为：
   - `solid-js` 与 `@solidjs/web` 版本对齐（DOM API、JSX 类型、`jsxImportSource` 均来自 `@solidjs/web`）。
   - Vite 插件用 `@solidjs/vite-plugin` 3.x（要求 Vite ≥ 8；`vite-plugin-solid` 2.x 仅支持 Solid 1.x，其 peer 范围不含 2.0）。
   - 组件测试用 `@solidjs/testing-library` 1.x（0.8.x 为 Solid 1.x 系列）。
   - 写前端代码前必读项目内 `solidjs-v2` skill；禁止 1.x 写法。
2. SSH 与 SFTP 基础能力使用 `russh` / `russh-sftp`。
3. 终端使用 xterm.js 5，优先 WebGL addon，回退 Canvas。
4. 监控使用 SSH 定时执行 `collect.sh`，Rust 解析 `key=value`。
5. IPC 使用类型化 command/event，Rust 结构体经 ts-rs 导出 TS bindings。
6. 存储使用 SQLite + 版本化迁移；凭据引用系统钥匙串，SQLite 不保存明文或可逆密文。
7. RDP、S3 同步不进入 M0；实现前必须另立 ADR，并通过 adapter 隔离。

## 3. 备选

| 方案 | 结论 |
|---|---|
| Electron | 否决：安装包与内存预算无法满足。 |
| ssh2 / libssh2 | 备选：仅在 russh 兼容性不足时评估桌面端替换。 |
| Monaco | 否决：体积过大；M0 曾计划远程编辑用 CodeMirror 6 懒加载，后续由 ADR-0006 改为系统编辑器。 |
| 自研终端渲染 | 否决：M0 不重复造轮子；xterm.js 可满足插件与回退需求。 |
| `vite-plugin-solid` 2.x + `solid-js/web` | 否决：属 Solid 1.x 生态；与 2.0 运行时不兼容（无 `solid-js/web` 导出、无 `solid-js/jsx-runtime`）。 |

## 4. 后果

- M0 不引入移动端专有依赖。
- Rust 承担连接、解析、传输、审批和审计等核心职责。
- RDP/S3 后续扩展不会迫使 SSH 工作台重写。
- 如 russh 出现兼容性问题，可按 SPEC-0001 的回环协议矩阵重新评估。
- Windows 构建依赖 MSVC 链接器（Visual Studio 2022 Build Tools "使用 C++ 的桌面开发"），由 `scripts/dev/setup-windows.ps1` 幂等安装与校验。

## 5. 重审条件

- russh 无法稳定覆盖 M0 回环协议矩阵。
- xterm.js 在 Windows WebView 中无法达到回显预算。
- Tauri v2 Windows 包体或内存超出预算且无法优化。
