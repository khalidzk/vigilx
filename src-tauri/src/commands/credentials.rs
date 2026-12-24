use tauri::State;
use vigilx_core::error::VigilxError;

use crate::credentials::CredentialState;

fn map_join<T>(result: Result<Result<T, VigilxError>, tauri::Error>) -> Result<T, VigilxError> {
    match result {
        Ok(inner) => inner,
        Err(error) => Err(VigilxError::Internal(error.to_string())),
    }
}

/// 写入（覆盖）凭据到系统 keyring。
#[tauri::command]
pub async fn credential_set(
    credentials: State<'_, CredentialState>,
    key: String,
    secret: String,
) -> Result<(), VigilxError> {
    let store = credentials.store();
    map_join(tauri::async_runtime::spawn_blocking(move || store.set(&key, &secret)).await)
}

/// 读取凭据；不存在返回 None（前端给出"先保存凭据"提示）。
#[tauri::command]
pub async fn credential_get(
    credentials: State<'_, CredentialState>,
    key: String,
) -> Result<Option<String>, VigilxError> {
    let store = credentials.store();
    map_join(tauri::async_runtime::spawn_blocking(move || store.get(&key)).await)
}

/// 删除凭据；不存在视为已删除（幂等）。
#[tauri::command]
pub async fn credential_delete(
    credentials: State<'_, CredentialState>,
    key: String,
) -> Result<(), VigilxError> {
    let store = credentials.store();
    map_join(tauri::async_runtime::spawn_blocking(move || store.delete(&key)).await)
}
