use tauri::State;

use vigilx_core::error::VigilxError;
use vigilx_core::monitor::model::MonitorSnapshot;

use crate::ssh_sessions::SshSessions;

/// 内置采集脚本（与 src-tauri/resources/monitor/collect.sh 同源，打进二进制）。
const COLLECT_SCRIPT: &str = include_str!("../../resources/monitor/collect.sh");

/// 在会话上执行一次采集并解析为快照（不写全局状态；前端按需轮询）。
#[tauri::command]
pub async fn collect_monitor(
    sessions: State<'_, SshSessions>,
    session_id: String,
) -> Result<MonitorSnapshot, VigilxError> {
    let session = sessions.registry.session(&session_id).await?;
    let output = session.lock().await.exec(COLLECT_SCRIPT).await?;
    let raw = String::from_utf8_lossy(&output.stdout);
    Ok(vigilx_core::monitor::parser::parse_collect_output(&raw)?.snapshot)
}
