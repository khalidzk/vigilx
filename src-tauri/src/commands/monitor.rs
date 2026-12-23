use tauri::State;

use crate::monitor::model::MonitorSnapshot;
use crate::state::AppState;

/// 返回最近一次监控快照；尚未采集时返回 null。
#[tauri::command]
pub fn get_monitor_snapshot(state: State<'_, AppState>) -> Option<MonitorSnapshot> {
    state.latest_monitor_snapshot()
}
