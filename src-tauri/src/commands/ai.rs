//! AI 供应商命令（ADR-0007）：密钥瞬态传入，不落盘、不进日志。
use tauri::{AppHandle, Emitter, State};
use vigilx_core::error::VigilxError;

use crate::ai::chat::{stream_chat, ChatRequest, ChatStreamChunk};
use crate::ai::provider::{list_models, AiProtocol};
use crate::diagnostics::Diagnostics;

/// 测试连接 = 拉模型列表；密钥仅作 header 瞬态使用（同 connect_ssh.secret 模式）。
#[tauri::command]
pub async fn ai_test_connection(
    diagnostics: State<'_, std::sync::Arc<Diagnostics>>,
    protocol: String,
    base_url: String,
    api_key: String,
) -> Result<Vec<String>, VigilxError> {
    let parsed = AiProtocol::parse(&protocol)?;
    let result = list_models(parsed, &base_url, &api_key).await;
    if let Err(error) = &result {
        // 只落稳定错误码，不落 baseUrl / 密钥（PRD-SET-005 同款边界）。
        let _ = diagnostics.log(
            "WARN",
            "ai",
            &format!("test connection failed code={}", error.code()),
        );
    }
    result
}

/// 流式对话：逐增量发 ai://stream 事件；密钥瞬态传入，不落盘。
#[tauri::command]
pub async fn ai_chat_stream(
    app: AppHandle,
    diagnostics: State<'_, std::sync::Arc<Diagnostics>>,
    request: ChatRequest,
) -> Result<(), VigilxError> {
    let parsed = AiProtocol::parse(&request.protocol)?;
    let request_id = request.request_id.clone();
    let result = stream_chat(
        parsed,
        &request.base_url,
        &request.model,
        &request.api_key,
        &request.messages,
        |delta, done| {
            let _ = app.emit(
                "ai://stream",
                ChatStreamChunk {
                    request_id: request_id.clone(),
                    delta: delta.to_string(),
                    done,
                },
            );
        },
    )
    .await;
    if let Err(error) = &result {
        let _ = diagnostics.log(
            "WARN",
            "ai",
            &format!("chat stream failed code={}", error.code()),
        );
    }
    result
}
