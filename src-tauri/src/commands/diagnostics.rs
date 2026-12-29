//! 诊断日志命令（PRD-SET-005）：开关 / 状态 / 清空；默认关闭。
use std::sync::Arc;

use tauri::State;
use vigilx_core::error::VigilxError;

use crate::diagnostics::{Diagnostics, DiagnosticsStatus};

#[tauri::command]
pub fn diagnostics_set_enabled(
    diagnostics: State<'_, Arc<Diagnostics>>,
    enabled: bool,
) -> Result<DiagnosticsStatus, VigilxError> {
    diagnostics.set_enabled(enabled)?;
    Ok(diagnostics.status())
}

#[tauri::command]
pub fn diagnostics_status(diagnostics: State<'_, Arc<Diagnostics>>) -> DiagnosticsStatus {
    diagnostics.status()
}

#[tauri::command]
pub fn diagnostics_clear(
    diagnostics: State<'_, Arc<Diagnostics>>,
) -> Result<DiagnosticsStatus, VigilxError> {
    diagnostics.clear()?;
    Ok(diagnostics.status())
}
