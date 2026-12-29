//! 审计辅助命令：危险命令确认记录（命令条路径）。
use tauri::{AppHandle, State};
use vigilx_core::error::VigilxError;

use crate::audit;
use crate::ssh_sessions::SshSessions;

/// 记录一条已被用户确认的危险命令（命令原文进审计，便于事后追溯）。
#[tauri::command]
pub async fn audit_record_command(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    session_id: String,
    command: String,
) -> Result<(), VigilxError> {
    audit::record(
        &app,
        &sessions.audit,
        "dangerous_command",
        &session_id,
        serde_json::json!({ "command": audit::redact_command_for_audit(&command), "confirmed": true }),
    );
    Ok(())
}
