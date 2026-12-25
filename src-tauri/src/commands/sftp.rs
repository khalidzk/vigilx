//! SFTP 命令：打开 / 关闭会话与目录级浏览操作（传输队列在 S4 后续 PR）。
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;
use vigilx_core::error::{VigilxError, CODE_INTERNAL, CODE_IO};
use vigilx_core::ssh::sftp::SftpClient;
use vigilx_core::ssh::sftp::{SftpEntry, SftpEntryKind};

use crate::ipc::models::SftpOpened;
use crate::ssh_sessions::SshSessions;
use std::path::{Path, PathBuf};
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
pub async fn sftp_home(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
) -> Result<String, VigilxError> {
    sftp_client(&sessions, sftp_id).await?.home().await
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

/// 本地目录条目（双栏的本地侧）。
#[derive(Clone, Debug, Serialize, TS)]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct LocalEntry {
    pub name: String,
    pub kind: SftpEntryKind,
    #[ts(type = "number | null")]
    pub size: Option<u64>,
}

fn local_kind(metadata: &std::fs::Metadata) -> SftpEntryKind {
    if metadata.is_dir() {
        SftpEntryKind::Dir
    } else if metadata.is_symlink() {
        SftpEntryKind::Symlink
    } else {
        SftpEntryKind::File
    }
}

fn local_entries(path: &Path) -> Result<Vec<LocalEntry>, VigilxError> {
    let mut entries = Vec::new();
    let read_dir = match std::fs::read_dir(path) {
        Ok(read_dir) => read_dir,
        Err(error) => return Err(VigilxError::coded(CODE_IO, format!("read_dir: {error}"))),
    };
    for entry in read_dir {
        let Ok(entry) = entry else { continue };
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        entries.push(LocalEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            kind: local_kind(&metadata),
            size: if metadata.is_dir() {
                None
            } else {
                Some(metadata.len())
            },
        });
    }
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(entries)
}

/// 浏览本地目录（空路径 = 用户主目录）。
#[tauri::command]
pub async fn local_read_dir(path: String) -> Result<Vec<LocalEntry>, VigilxError> {
    let resolved = if path.trim().is_empty() {
        std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .map(PathBuf::from)
            .map_err(|_| VigilxError::coded(CODE_IO, "home directory not found"))?
    } else {
        PathBuf::from(&path)
    };
    tokio::task::spawn_blocking(move || local_entries(&resolved))
        .await
        .map_err(|error| VigilxError::coded(CODE_INTERNAL, format!("local join: {error}")))?
}

/// 单文件传输结果（字节数）。
#[derive(Clone, Debug, Serialize, TS)]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct TransferOutcome {
    #[ts(type = "number")]
    pub bytes: u64,
}

fn emit_transfer(app: &AppHandle, kind: &str, path: &str, bytes: usize) {
    let _ = app.emit(
        "sftp://transfer",
        serde_json::json!({ "kind": kind, "path": path, "bytes": bytes, "state": "completed" }),
    );
}

/// 下载远端文件到本地路径（整文件；分片 / 断点续传在后续 PR）。
#[tauri::command]
pub async fn sftp_download_file(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    remote_path: String,
    local_path: String,
) -> Result<TransferOutcome, VigilxError> {
    let client = sftp_client(&sessions, sftp_id).await?;
    let bytes = client.read_file(&remote_path).await?;
    if let Some(parent) = Path::new(&local_path).parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("create parent: {error}")))?;
    }
    tokio::fs::write(&local_path, &bytes)
        .await
        .map_err(|error| VigilxError::coded(CODE_IO, format!("local write: {error}")))?;
    emit_transfer(&app, "download", &remote_path, bytes.len());
    Ok(TransferOutcome {
        bytes: bytes.len() as u64,
    })
}

/// 上传本地文件到远端路径（整文件，覆盖远端同名文件）。
#[tauri::command]
pub async fn sftp_upload_file(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    local_path: String,
    remote_path: String,
) -> Result<TransferOutcome, VigilxError> {
    let client = sftp_client(&sessions, sftp_id).await?;
    let bytes = tokio::fs::read(&local_path)
        .await
        .map_err(|error| VigilxError::coded(CODE_IO, format!("local read: {error}")))?;
    client.write_file(&remote_path, &bytes).await?;
    emit_transfer(&app, "upload", &remote_path, bytes.len());
    Ok(TransferOutcome {
        bytes: bytes.len() as u64,
    })
}
