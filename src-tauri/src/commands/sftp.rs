//! SFTP 命令：打开 / 关闭会话与目录级浏览操作（传输队列在 S4 后续 PR）。
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;
use vigilx_core::error::{VigilxError, CODE_INTERNAL, CODE_IO};
use vigilx_core::ssh::sftp::SftpClient;
use vigilx_core::ssh::sftp::{SftpEntry, SftpEntryKind};

use crate::ipc::models::SftpOpened;
use crate::ipc::models::TransferState;
use crate::sessions::{SessionRegistry, TransferRecord};
use crate::ssh_sessions::SshSessions;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex as StdMutex,
};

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
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<(), VigilxError> {
    let session_id = sftp_session_id(&sessions, sftp_id).await;
    sftp_client(&sessions, sftp_id).await?.mkdir(&path).await?;
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_mkdir",
        &session_id,
        serde_json::json!({ "path": path }),
    );
    Ok(())
}

#[tauri::command]
pub async fn sftp_rename(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    from_path: String,
    to_path: String,
) -> Result<(), VigilxError> {
    let session_id = sftp_session_id(&sessions, sftp_id).await;
    sftp_client(&sessions, sftp_id)
        .await?
        .rename(&from_path, &to_path)
        .await?;
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_rename",
        &session_id,
        serde_json::json!({ "from": from_path, "to": to_path }),
    );
    Ok(())
}

#[tauri::command]
pub async fn sftp_remove_file(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<(), VigilxError> {
    let session_id = sftp_session_id(&sessions, sftp_id).await;
    sftp_client(&sessions, sftp_id)
        .await?
        .remove_file(&path)
        .await?;
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_delete",
        &session_id,
        serde_json::json!({ "path": path }),
    );
    Ok(())
}

#[tauri::command]
pub async fn sftp_remove_dir(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<(), VigilxError> {
    let session_id = sftp_session_id(&sessions, sftp_id).await;
    sftp_client(&sessions, sftp_id)
        .await?
        .remove_dir(&path)
        .await?;
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_delete",
        &session_id,
        serde_json::json!({ "path": path }),
    );
    Ok(())
}

async fn sftp_session_id(sessions: &SshSessions, sftp_id: u64) -> String {
    sessions
        .registry
        .sftp(sftp_id)
        .await
        .map(|handle| handle.session_id.clone())
        .unwrap_or_else(|_| "unknown".to_string())
}

#[tauri::command]
pub async fn audit_export(
    sessions: State<'_, SshSessions>,
    target_path: String,
) -> Result<u64, VigilxError> {
    sessions.audit.export_to(Path::new(&target_path))
}

/// 本地目录条目（双栏的本地侧）。
#[derive(Clone, Debug, Serialize, TS)]
#[ts(export, export_to = "../../../../../../src/lib/ipc/bindings/")]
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
fn emit_transfer_state(app: &AppHandle, state: &TransferState) {
    let _ = app.emit("sftp://transfer", state);
}

async fn spawn_transfer(
    app: &AppHandle,
    registry: &Arc<SessionRegistry>,
    handle: Arc<crate::sessions::SftpHandle>,
    kind: &'static str,
    remote_path: String,
    local_path: String,
    total: Option<u64>,
) -> TransferState {
    let id = registry.next_transfer_id();
    let state = Arc::new(StdMutex::new(TransferState {
        id,
        kind: kind.to_string(),
        remote_path: remote_path.clone(),
        local_path: local_path.clone(),
        state: "queued".to_string(),
        bytes_done: 0,
        total_bytes: total,
        error: None,
    }));
    let cancel = Arc::new(AtomicBool::new(false));
    let record = TransferRecord {
        session_id: handle.session_id.clone(),
        cancel: cancel.clone(),
        state: state.clone(),
    };
    registry.insert_transfer(id, record).await;
    {
        let guard = state.lock().unwrap();
        emit_transfer_state(app, &guard);
    }

    let task_app = app.clone();
    let task_registry = registry.clone();
    let task_client = handle.client.clone();
    let task_state = state.clone();
    let task_cancel = cancel.clone();
    tokio::spawn(async move {
        let _permit = task_registry.transfer_gate().acquire_owned().await;
        {
            let mut guard = task_state.lock().unwrap();
            guard.state = "running".to_string();
            emit_transfer_state(&task_app, &guard);
        }
        let emit_app = task_app.clone();
        let cb_state = task_state.clone();
        let last_emit = Arc::new(AtomicU64::new(0));
        let cb_last = last_emit.clone();
        let on_progress = move |done: u64, total: Option<u64>| {
            {
                let mut guard = cb_state.lock().unwrap();
                guard.bytes_done = done;
                guard.total_bytes = total;
            }
            let last = cb_last.load(Ordering::Relaxed);
            if done.saturating_sub(last) >= 256 * 1024 {
                cb_last.store(done, Ordering::Relaxed);
                let snapshot = cb_state.lock().unwrap().clone();
                emit_transfer_state(&emit_app, &snapshot);
            }
        };
        let result = if kind == "download" {
            task_client
                .download_to_file(
                    &remote_path,
                    Path::new(&local_path),
                    &on_progress,
                    &task_cancel,
                )
                .await
        } else {
            task_client
                .upload_from_file(
                    Path::new(&local_path),
                    &remote_path,
                    &on_progress,
                    &task_cancel,
                )
                .await
        };
        {
            let mut guard = task_state.lock().unwrap();
            match result {
                Ok(bytes) => {
                    guard.state = "completed".to_string();
                    guard.bytes_done = bytes;
                }
                Err(error) => {
                    if error.code() == vigilx_core::error::CODE_SFTP_CANCELLED {
                        guard.state = "cancelled".to_string();
                    } else {
                        guard.state = "failed".to_string();
                        guard.error = Some(error.to_string());
                    }
                }
            }
            let snapshot = guard.clone();
            emit_transfer_state(&task_app, &snapshot);
        }
    });
    let snapshot = state.lock().unwrap().clone();
    snapshot
}

#[tauri::command]
pub async fn sftp_enqueue_download(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    remote_path: String,
    local_path: String,
) -> Result<TransferState, VigilxError> {
    let handle = sessions.registry.sftp(sftp_id).await?;
    let total = handle.client.file_size(&remote_path).await?;
    Ok(spawn_transfer(
        &app,
        &sessions.registry,
        handle,
        "download",
        remote_path,
        local_path,
        total,
    )
    .await)
}

#[tauri::command]
pub async fn sftp_enqueue_upload(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    local_path: String,
    remote_path: String,
) -> Result<TransferState, VigilxError> {
    let handle = sessions.registry.sftp(sftp_id).await?;
    let total = tokio::fs::metadata(&local_path)
        .await
        .map_err(|error| VigilxError::coded(CODE_IO, format!("local metadata: {error}")))?
        .len();
    Ok(spawn_transfer(
        &app,
        &sessions.registry,
        handle,
        "upload",
        remote_path,
        local_path,
        Some(total),
    )
    .await)
}

#[tauri::command]
pub async fn sftp_cancel_transfer(
    sessions: State<'_, SshSessions>,
    transfer_id: u64,
) -> Result<bool, VigilxError> {
    Ok(sessions.registry.cancel_transfer(transfer_id).await)
}

#[tauri::command]
pub async fn sftp_transfer_list(
    sessions: State<'_, SshSessions>,
) -> Result<Vec<TransferState>, VigilxError> {
    Ok(sessions.registry.transfer_list().await)
}
