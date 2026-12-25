//! SFTP 命令：打开 / 关闭会话与目录级浏览操作（传输队列在 S4 后续 PR）。
use tauri::State;
use vigilx_core::ssh::sftp::SftpEntry;
use vigilx_core::{error::VigilxError, ssh::sftp::SftpClient};

use crate::ipc::models::SftpOpened;
use crate::ssh_sessions::SshSessions;
use std::sync::Arc;

/// 在既有 SSH 会话上打开一个 SFTP 会话，返回 `sftp_id`。
pub async fn sftp_open_impl(
    registry: &crate::sessions::SessionRegistry,
    session_id: &str,
) -> Result<SftpOpened, VigilxError> {
    let session = registry.session(session_id).await?;
    let channel = session.lock().await.open_session_channel().await?;
    let client = Arc::new(SftpClient::open(channel).await?);
    let sftp_id = registry.next_sftp_id();
    registry
        .insert_sftp(
            sftp_id,
            Arc::new(crate::sessions::SftpHandle {
                client,
                session_id: session_id.to_string(),
            }),
        )
        .await;
    Ok(SftpOpened { sftp_id })
}

async fn sftp_client(sessions: &SshSessions, sftp_id: u64) -> Result<Arc<SftpClient>, VigilxError> {
    Ok(sessions.registry.sftp(sftp_id).await?.client.clone())
}

#[tauri::command]
pub async fn sftp_open(
    sessions: State<'_, SshSessions>,
    session_id: String,
) -> Result<SftpOpened, VigilxError> {
    sftp_open_impl(&sessions.registry, &session_id).await
}

#[tauri::command]
pub async fn sftp_close(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
) -> Result<bool, VigilxError> {
    let client = sftp_client(&sessions, sftp_id).await?;
    client.close().await?;
    Ok(sessions.registry.remove_sftp(sftp_id).await)
}

#[tauri::command]
pub async fn sftp_read_dir(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<Vec<SftpEntry>, VigilxError> {
    sftp_client(&sessions, sftp_id).await?.read_dir(&path).await
}

#[tauri::command]
pub async fn sftp_mkdir(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<(), VigilxError> {
    sftp_client(&sessions, sftp_id).await?.mkdir(&path).await
}

#[tauri::command]
pub async fn sftp_rename(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    from_path: String,
    to_path: String,
) -> Result<(), VigilxError> {
    sftp_client(&sessions, sftp_id)
        .await?
        .rename(&from_path, &to_path)
        .await
}

#[tauri::command]
pub async fn sftp_remove_file(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<(), VigilxError> {
    sftp_client(&sessions, sftp_id)
        .await?
        .remove_file(&path)
        .await
}

#[tauri::command]
pub async fn sftp_remove_dir(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<(), VigilxError> {
    sftp_client(&sessions, sftp_id)
        .await?
        .remove_dir(&path)
        .await
}
