//! SFTP 命令：打开 / 关闭会话与目录级浏览操作（传输队列在 S4 后续 PR）。
use crate::ipc::models::SftpEntryKind;
use tauri::{AppHandle, Emitter, Manager, State};
use vigilx_core::error::CODE_SFTP_OPERATION_FAILED;
use vigilx_core::error::{VigilxError, CODE_INTERNAL, CODE_IO};
use vigilx_core::ssh::sftp::{SftpClient, SftpEntry};

use crate::ipc::models::{EditOpened, EditSaveResult, SftpOpened, TransferState};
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

pub use crate::ipc::models::LocalEntry;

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

enum TransferOutcome {
    Completed(u64),
    Failed {
        error: VigilxError,
        resumable: bool,
        resume_offset: u64,
    },
}

#[allow(clippy::too_many_arguments)]
async fn spawn_transfer(
    app: &AppHandle,
    registry: &Arc<SessionRegistry>,
    sftp_id: u64,
    handle: Arc<crate::sessions::SftpHandle>,
    kind: &'static str,
    remote_path: String,
    local_path: String,
    total: Option<u64>,
) -> TransferState {
    let id = registry.next_transfer_id();
    let state = Arc::new(StdMutex::new(TransferState {
        id,
        sftp_id,
        kind: kind.to_string(),
        remote_path: remote_path.clone(),
        local_path: local_path.clone(),
        state: "queued".to_string(),
        bytes_done: 0,
        total_bytes: total,
        error: None,
        resumable: false,
        resume_offset_bytes: 0,
    }));
    let cancel = Arc::new(AtomicBool::new(false));
    let record = TransferRecord {
        sftp_id,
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
        let outcome = match result {
            Ok(bytes) => TransferOutcome::Completed(bytes),
            Err(error) => {
                let snapshot = task_state.lock().unwrap().clone();
                let cancelled = error.code() == vigilx_core::error::CODE_SFTP_CANCELLED;
                let kind = snapshot.kind.clone();
                let remote_path = snapshot.remote_path.clone();
                let local_path = snapshot.local_path.clone();
                {
                    let mut first_guard = task_state.lock().unwrap();
                    first_guard.state = if cancelled { "cancelled" } else { "failed" }.to_string();
                    if !cancelled {
                        first_guard.error = Some(error.to_string());
                    }
                }
                let resume_offset =
                    transfer_resume_offset(&task_client, &kind, &remote_path, &local_path).await;
                TransferOutcome::Failed {
                    error,
                    resumable: resume_offset.is_some(),
                    resume_offset: resume_offset.unwrap_or_default(),
                }
            }
        };
        {
            let mut guard = task_state.lock().unwrap();
            match outcome {
                TransferOutcome::Completed(bytes) => {
                    guard.state = "completed".to_string();
                    guard.bytes_done = bytes;
                }
                TransferOutcome::Failed {
                    error,
                    resumable,
                    resume_offset,
                } => {
                    guard.state = if error.code() == vigilx_core::error::CODE_SFTP_CANCELLED {
                        "cancelled"
                    } else {
                        "failed"
                    }
                    .to_string();
                    guard.error = if error.code() == vigilx_core::error::CODE_SFTP_CANCELLED {
                        None
                    } else {
                        Some(error.to_string())
                    };
                    guard.resumable = resumable;
                    guard.resume_offset_bytes = resume_offset;
                }
            }
        }
        {
            let snapshot = task_state.lock().unwrap().clone();
            emit_transfer_state(&task_app, &snapshot);
        }
    });
    let snapshot = state.lock().unwrap().clone();
    snapshot
}

async fn transfer_resume_offset(
    client: &Arc<SftpClient>,
    kind: &str,
    remote_path: &str,
    local_path: &str,
) -> Option<u64> {
    if kind == "download" {
        client
            .download_resume_offset(remote_path, Path::new(local_path))
            .await
            .unwrap_or(None)
    } else {
        client
            .upload_resume_offset(Path::new(local_path), remote_path)
            .await
            .unwrap_or(None)
    }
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
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_download",
        &handle.session_id,
        serde_json::json!({ "remotePath": remote_path.as_str(), "localPath": local_path.as_str(), "bytes": total }),
    );
    Ok(spawn_transfer(
        &app,
        &sessions.registry,
        sftp_id,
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
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_upload",
        &handle.session_id,
        serde_json::json!({ "remotePath": remote_path.as_str(), "localPath": local_path.as_str(), "bytes": total }),
    );
    Ok(spawn_transfer(
        &app,
        &sessions.registry,
        sftp_id,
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
pub async fn sftp_resume_transfer(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    transfer_id: u64,
) -> Result<TransferState, VigilxError> {
    let claim = sessions.registry.claim_resume_transfer(transfer_id).await?;
    emit_transfer_state(&app, &claim.state);
    let handle_result = sessions.registry.sftp(claim.sftp_id).await;
    let handle = match handle_result {
        Ok(handle) if handle.session_id == claim.session_id => handle,
        Ok(handle) => {
            let rollback_state = claim.rollback_state.clone();
            sessions
                .registry
                .rollback_resume_transfer(transfer_id, rollback_state.clone())
                .await;
            emit_transfer_state(&app, &rollback_state);
            return Err(VigilxError::coded(
                CODE_SFTP_OPERATION_FAILED,
                format!(
                    "resume session mismatch: expected {}, got {}",
                    claim.session_id, handle.session_id
                ),
            ));
        }
        Err(error) => {
            let rollback_state = claim.rollback_state.clone();
            sessions
                .registry
                .rollback_resume_transfer(transfer_id, rollback_state.clone())
                .await;
            emit_transfer_state(&app, &rollback_state);
            return Err(error);
        }
    };
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_resume",
        &claim.session_id,
        serde_json::json!({
            "transferId": transfer_id,
            "remotePath": claim.remote_path.as_str(),
            "localPath": claim.local_path.as_str(),
            "offset": claim.resume_offset_bytes,
        }),
    );
    let kind = if claim.kind == "download" {
        "download"
    } else {
        "upload"
    };
    let new_state = spawn_transfer(
        &app,
        &sessions.registry,
        claim.sftp_id,
        handle,
        kind,
        claim.remote_path,
        claim.local_path,
        claim.total_bytes,
    )
    .await;
    sessions.registry.remove_transfer(transfer_id).await;
    Ok(new_state)
}

#[tauri::command]
pub async fn sftp_transfer_list(
    sessions: State<'_, SshSessions>,
) -> Result<Vec<TransferState>, VigilxError> {
    Ok(sessions.registry.transfer_list().await)
}

/// 远程编辑本地落盘文件名：仅允许安全文本类型，并拒绝路径穿越、控制字符和保留名。
fn local_edit_file_name(remote_path: &str) -> Result<String, VigilxError> {
    const EDITABLE_EXTENSIONS: [&str; 15] = [
        "txt",
        "md",
        "markdown",
        "log",
        "json",
        "jsonc",
        "yaml",
        "yml",
        "toml",
        "ini",
        "cfg",
        "conf",
        "properties",
        "csv",
        "tsv",
    ];
    const EDITABLE_FILE_NAMES: [&str; 8] = [
        "dockerfile",
        "makefile",
        "procfile",
        ".gitignore",
        ".gitattributes",
        ".editorconfig",
        ".npmrc",
        ".env",
    ];
    const RESERVED_WINDOWS_NAMES: [&str; 22] = [
        "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
        "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    ];
    let raw = Path::new(remote_path)
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| VigilxError::coded(CODE_IO, "remote file name is invalid"))?;
    if raw.is_empty()
        || raw.len() > 255
        || raw != raw.trim()
        || raw.ends_with('.')
        || raw.chars().any(|character| {
            character.is_control()
                || matches!(
                    character,
                    '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*'
                )
        })
    {
        return Err(VigilxError::coded(CODE_IO, "remote file name is unsafe"));
    }

    let path = Path::new(raw);
    if !matches!(
        path.components().next(),
        Some(std::path::Component::Normal(_))
    ) {
        return Err(VigilxError::coded(CODE_IO, "remote file name is unsafe"));
    }
    let stem = path
        .file_stem()
        .and_then(|name| name.to_str())
        .ok_or_else(|| VigilxError::coded(CODE_IO, "remote file name is unsafe"))?;
    if RESERVED_WINDOWS_NAMES.contains(&stem.to_ascii_lowercase().as_str()) {
        return Err(VigilxError::coded(CODE_IO, "remote file name is reserved"));
    }
    let extension = path
        .extension()
        .and_then(|name| name.to_str())
        .map(|name| name.to_ascii_lowercase())
        .unwrap_or_default();
    let lowercase_name = raw.to_ascii_lowercase();
    if !EDITABLE_EXTENSIONS.contains(&extension.as_str())
        && !EDITABLE_FILE_NAMES.contains(&lowercase_name.as_str())
    {
        return Err(VigilxError::coded(
            CODE_IO,
            "remote file type is not supported for editing",
        ));
    }
    Ok(raw.to_string())
}

/// 用系统文本编辑器打开本地文件；Windows 固定 Notepad 兜底，避免文件关联执行任意处理器。
fn open_in_default_editor(path: &Path) -> Result<(), VigilxError> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("notepad.exe")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|error| VigilxError::coded(CODE_IO, format!("open editor: {error}")))
    }
    #[cfg(target_os = "macos")]
    {
        return std::process::Command::new("open")
            .arg("-e")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|error| VigilxError::coded(CODE_IO, format!("open editor: {error}")));
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|error| VigilxError::coded(CODE_IO, format!("open editor: {error}")))
    }
}

/// 远程编辑第一步：拉取到临时目录，记录指纹，交给系统编辑器。
#[tauri::command]
pub async fn sftp_edit_open(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    remote_path: String,
) -> Result<EditOpened, VigilxError> {
    let handle = sessions.registry.sftp(sftp_id).await?;
    let bytes = handle.client.read_file(&remote_path).await?;
    let original_hash = vigilx_core::ssh::edit::content_hash(&bytes);
    let edit_id = sessions.registry.next_edit_id();
    let edit_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| VigilxError::coded(CODE_IO, format!("data dir: {error}")))?
        .join("edit")
        .join(edit_id.to_string());
    let file_name = local_edit_file_name(&remote_path)?;
    let local_path = edit_dir.join(&file_name);
    tokio::fs::create_dir_all(&edit_dir)
        .await
        .map_err(|error| VigilxError::coded(CODE_IO, format!("edit dir: {error}")))?;
    tokio::fs::write(&local_path, &bytes)
        .await
        .map_err(|error| VigilxError::coded(CODE_IO, format!("edit write: {error}")))?;
    sessions
        .registry
        .insert_edit(
            edit_id,
            crate::sessions::EditSession {
                sftp_id,
                session_id: handle.session_id.clone(),
                remote_path: remote_path.clone(),
                local_path: local_path.clone(),
                original_hash: Arc::new(StdMutex::new(original_hash)),
            },
        )
        .await;
    if let Err(error) = open_in_default_editor(&local_path) {
        sessions.registry.remove_edit(edit_id).await;
        tokio::fs::remove_dir_all(&edit_dir).await.ok();
        return Err(error);
    }
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_edit_open",
        &handle.session_id,
        serde_json::json!({ "remotePath": remote_path.as_str(), "localPath": local_path.to_string_lossy() }),
    );
    Ok(EditOpened {
        edit_id,
        local_path: local_path.to_string_lossy().to_string(),
        remote_path,
    })
}

/// 远程编辑回传：远端内容与拉取指纹不同且未 `force` 时返回冲突（不覆盖）。
#[tauri::command]
pub async fn sftp_edit_save(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    edit_id: u64,
    force: bool,
) -> Result<EditSaveResult, VigilxError> {
    let edit = sessions.registry.edit(edit_id).await?;
    let handle = sessions.registry.sftp(edit.sftp_id).await?;
    let current_remote = handle.client.read_file(&edit.remote_path).await?;
    let original = edit.original_hash.lock().unwrap().clone();
    let changed = vigilx_core::ssh::edit::remote_changed(&original, &current_remote);
    if changed && !force {
        crate::audit::record(
            &app,
            &sessions.audit,
            "file_edit_conflict",
            &edit.session_id,
            serde_json::json!({ "remotePath": edit.remote_path.as_str() }),
        );
        return Ok(EditSaveResult {
            saved: false,
            conflict: true,
        });
    }
    let local_bytes = tokio::fs::read(&edit.local_path)
        .await
        .map_err(|error| VigilxError::coded(CODE_IO, format!("edit read: {error}")))?;
    handle
        .client
        .write_file(&edit.remote_path, &local_bytes)
        .await?;
    *edit.original_hash.lock().unwrap() = vigilx_core::ssh::edit::content_hash(&local_bytes);
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_edit_save",
        &edit.session_id,
        serde_json::json!({ "remotePath": edit.remote_path.as_str(), "bytes": local_bytes.len(), "overwritten": changed }),
    );
    Ok(EditSaveResult {
        saved: true,
        conflict: false,
    })
}

/// 放弃远程编辑：删除临时目录并移除会话。
#[tauri::command]
pub async fn sftp_edit_discard(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    edit_id: u64,
) -> Result<bool, VigilxError> {
    let existing = sessions.registry.edit(edit_id).await.ok();
    let removed = sessions.registry.remove_edit(edit_id).await;
    if let Some(edit) = existing {
        if let Some(dir) = edit.local_path.parent() {
            tokio::fs::remove_dir_all(dir).await.ok();
        }
        crate::audit::record(
            &app,
            &sessions.audit,
            "file_edit_discard",
            &edit.session_id,
            serde_json::json!({ "remotePath": edit.remote_path }),
        );
    }
    Ok(removed)
}

/// 目录拖入上传：递归规划后创建远端目录并逐文件入队；返回入队文件数。
#[tauri::command]
pub async fn sftp_upload_dir(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    local_path: String,
    remote_path: String,
) -> Result<usize, VigilxError> {
    let handle = sessions.registry.sftp(sftp_id).await?;
    let plan_local = local_path.clone();
    let plan_remote = remote_path.clone();
    let plan = tokio::task::spawn_blocking(move || {
        vigilx_core::ssh::upload_plan::plan_dir_upload(Path::new(&plan_local), &plan_remote)
    })
    .await
    .map_err(|error| VigilxError::coded(CODE_INTERNAL, format!("plan join: {error}")))??;
    for dir in &plan.remote_dirs {
        if let Err(error) = handle.client.mkdir(dir).await {
            let exists = handle.client.try_exists(dir).await.unwrap_or(false);
            if !exists {
                return Err(error);
            }
        }
    }
    let queued = plan.files.len();
    for (local, remote) in plan.files {
        let total = tokio::fs::metadata(&local)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local metadata: {error}")))?
            .len();
        spawn_transfer(
            &app,
            &sessions.registry,
            sftp_id,
            handle.clone(),
            "upload",
            remote.clone(),
            local.to_string_lossy().to_string(),
            Some(total),
        )
        .await;
    }
    crate::audit::record(
        &app,
        &sessions.audit,
        "file_upload_dir",
        &handle.session_id,
        serde_json::json!({ "localPath": local_path.as_str(), "remotePath": remote_path.as_str(), "files": queued }),
    );
    Ok(queued)
}

/// 本地路径是否为目录（拖入上传分流用）。
#[tauri::command]
pub async fn local_path_is_dir(path: String) -> Result<bool, VigilxError> {
    let probe = path.clone();
    tokio::task::spawn_blocking(move || std::fs::metadata(&probe).map(|meta| meta.is_dir()))
        .await
        .map_err(|error| VigilxError::coded(CODE_INTERNAL, format!("stat join: {error}")))?
        .map_err(|error| VigilxError::coded(CODE_IO, format!("stat {path}: {error}")))
}

/// 远程路径是否存在（上传前覆盖确认用）。
#[tauri::command]
pub async fn sftp_exists(
    sessions: State<'_, SshSessions>,
    sftp_id: u64,
    path: String,
) -> Result<bool, VigilxError> {
    sftp_client(&sessions, sftp_id)
        .await?
        .try_exists(&path)
        .await
}

#[cfg(test)]
mod local_edit_file_name_tests {
    use super::local_edit_file_name;

    #[test]
    fn keeps_a_safe_remote_file_name_and_extension() {
        assert_eq!(local_edit_file_name("/var/log/app.log").unwrap(), "app.log");
        assert_eq!(
            local_edit_file_name("/site/config notes&more.md").unwrap(),
            "config notes&more.md"
        );
        assert_eq!(
            local_edit_file_name("/app/Dockerfile").unwrap(),
            "Dockerfile"
        );
        assert_eq!(
            local_edit_file_name("/app/.gitignore").unwrap(),
            ".gitignore"
        );
    }

    #[test]
    fn rejects_path_traversal_and_unsafe_names() {
        for remote_path in ["/data/..", "/data/../.."] {
            assert!(local_edit_file_name(remote_path).is_err());
        }
    }

    #[test]
    fn rejects_windows_executable_names() {
        for remote_path in [
            "/tmp/evil.exe",
            "/tmp/evil.bat",
            "/tmp/evil.lnk",
            "/tmp/evil.py",
            "/tmp/evil.jse",
            "/tmp/evil.url",
            "/tmp/unknown.foo",
            "/tmp/NUL.txt",
        ] {
            assert!(local_edit_file_name(remote_path).is_err());
        }
    }
}
