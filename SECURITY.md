# 安全策略 / Security Policy

VigilX 处理 SSH / RDP 凭据、S3 同步密钥和 AI 供应商 API Key，安全问题优先于功能。

## 报告漏洞 / Reporting a Vulnerability

**请勿在公开 Issue 中披露漏洞细节。** 使用 GitHub 私密漏洞报告：

仓库页 → **Security** 标签 → **Report a vulnerability**。

（English: please use GitHub's private vulnerability reporting on the **Security** tab. Do not open a public issue.）

如果私密报告不可用，可先开一个不含细节的 Issue，维护者会通过其他渠道联系你。

请尽量包含：受影响版本或 commit、复现步骤、影响范围、是否已有利用方式。**不要附上真实主机地址、真实凭据或生产数据。**

## 响应

- 确认收到：3 个工作日内。
- 严重问题（远程代码执行、凭据泄露、沙箱 / 审批绕过）：目标 7 天内修复或给出缓解方案。
- 其他问题：随下一个 patch 版本修复，并在 Release 说明中致谢（除非你希望匿名）。

## 范围

重点关注的领域：

- 凭据存储与钥匙串引用；任何把明文凭据写入 SQLite、日志、崩溃报告的路径。
- SSH / SFTP / RDP 连接层：主机密钥校验、跳板链、会话隔离。
- AI 审批分级与执行器：高风险命令是否可能绕过审批；审计日志完整性。
- S3 同步加密：密钥派生、文件名 / 元数据泄露、冲突合并。
- Tauri 能力（capabilities）与 IPC 暴露面；前端 XSS 到原生命令的链路。
- 打包与更新链路：供应链、签名、SHA256SUMS。

不在范围内：需要本地管理员权限或物理接触的问题；仅影响自己数据的配置错误。

## 开发者须知

- `.env.example` 只放占位符；真实值只进 `.env.local`（已忽略）、系统钥匙串或 CI Secrets。
- 测试夹具只用占位符；SSH 集成测试只连进程内回环服务端，不连真实主机。
- 改动触及 ssh / RDP / 同步 / 凭据 / AI / 审计模块时，必须跑安全扫描与独立评审（见 `AGENTS.md`、`docs/ai-dev-workflow.md`）。
