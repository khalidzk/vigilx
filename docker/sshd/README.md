# 本地 SSH 靶机（B 方案）

- 启动：`docker compose -f docker/sshd/compose.yaml up -d --build`
- 连接：`ssh -p 2222 vigilx@127.0.0.1`，默认密码 `dev-only-placeholder`（占位符；要改就在本目录建 `.env` 写 `DEV_PASSWORD=...`，`.env` 已 gitignore）。
- 停止：`docker compose -f docker/sshd/compose.yaml down`
- 端口只绑定 `127.0.0.1`；root 禁止登录；不挂载任何宿主目录。

集成测试不依赖它（用进程内 russh 服务端）；它只用于手工验证 App 的连接 / 终端 / 监控。
