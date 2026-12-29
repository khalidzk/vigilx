use crate::ipc::models::AppInfo;
use tauri::{AppHandle, Manager};
use vigilx_core::error::{VigilxError, CODE_IO};
/// 返回应用元信息；前端用于标题栏版本号与诊断页。
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo::current()
}

/// 返回应用数据目录绝对路径（设置-通用展示；诊断日志目录同级）。
#[tauri::command]
pub fn data_dir(app: AppHandle) -> Result<String, VigilxError> {
    app.path()
        .app_config_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| VigilxError::coded(CODE_IO, format!("data dir: {error}")))
}
