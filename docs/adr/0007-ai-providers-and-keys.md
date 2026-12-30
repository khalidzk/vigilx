# ADR-0007 · AI 供应商协议与密钥（BYOK）

> 状态：已接受（2026-12-29，维护者批准 SPEC-0006 时确认）  
> 关联：SPEC-0006 §3.1 / §4 / §5；PRD-AI-001 / 007；NFR-SEC-001

## 背景

M2 AI 助手 BYOK：用户自带供应商密钥，支持 OpenAI Chat Completions 兼容与 Anthropic Messages 两种协议。密钥绝不能进 SQLite / 日志 / AI 上下文。

## 决策

1. **协议 adapter**：Rust 侧统一 `AiProvider` trait（`test_connection` / `list_models` / `stream_chat`），两个实现：
   - `openai`：`POST {baseUrl}/chat/completions`（stream SSE），模型列表 `GET {baseUrl}/models`，`Authorization: Bearer <key>`。
   - `anthropic`：`POST {baseUrl}/v1/messages`（`anthropic-version: 2023-06-01`），模型列表 `GET {baseUrl}/v1/models`，`x-api-key: <key>`。
   - HTTP 用 `reqwest`（已有依赖，rustls）；超时 / 401 / 网络错误映射稳定错误码 `ai.timeout` / `ai.auth_failed` / `ai.provider_unreachable`。
2. **密钥存储**：复用系统 keyring（`credential_set/get/delete`），key = `ai:<providerId>`；SQLite `ai_providers` 表只存 id / name / protocol / base_url / model，**无密钥列**。
3. **密钥流转**：前端发起调用时从 keyring 取密钥、经 IPC 瞬态传给 Rust（同 `connect_ssh.secret` 模式）；Rust 不缓存密钥到磁盘；`Debug` 不输出；错误串不含密钥。
4. **UI**：密钥输入 `type=password`，保存后显示 `••••`，永不回显；"测试连接"拉模型列表验证。

## 后果

- 供应商配置可同步（非敏感），密钥永不同步（PRD-SYNC-004）。
- 新协议 = 新 adapter + spec 变更；不允许自由文本 URL 注入（baseUrl 校验 https / http 回环）。
