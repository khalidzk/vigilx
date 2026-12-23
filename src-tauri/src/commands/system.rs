use crate::ipc::models::AppInfo;

/// 返回应用元信息；前端用于标题栏版本号与诊断页。
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo::current()
}
