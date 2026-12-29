//! AI 供应商命令（ADR-0007）：密钥瞬态传入，不落盘、不进日志。
use tauri::State;
use vigilx_core::error::VigilxError;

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
