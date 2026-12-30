//! SFTP 会话封装：浏览与文件操作。
//! 客户端跑在 `channel.into_stream()` 上；错误统一映射为 `sftp.*` 稳定错误码。
use russh::Channel;
use russh_sftp::client::{error::Error as SftpClientError, fs::Metadata, SftpSession};
use russh_sftp::protocol::{FileAttributes, FileType, OpenFlags, StatusCode};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::UNIX_EPOCH;
use ts_rs::TS;

use crate::error::{
    VigilxError, CODE_IO, CODE_SFTP_CANCELLED, CODE_SFTP_OPERATION_FAILED, CODE_SSH_CHANNEL_FAILED,
};

/// 目录条目（TS 侧渲染用）；`size` / `mtime` 缺失时为 null（SFTP 协议允许不带属性）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct SftpEntry {
    pub name: String,
    pub kind: SftpEntryKind,
    #[ts(type = "number | null")]
    pub size: Option<u64>,
    #[ts(type = "number | null")]
    pub modified_unix_secs: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub enum SftpEntryKind {
    Dir,
    File,
    Symlink,
    Other,
}

/// 续传分片身份；源身份变化时旧分片必须作废。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransferPartMeta {
    kind: String,
    target_path: String,
    source_size: u64,
    source_mtime_secs: u64,
    source_mtime_nanos: u32,
    permissions: Option<u32>,
}

/// 一次 SFTP 会话；生命周期跟随通道，`close` 幂等。
pub struct SftpClient {
    session: SftpSession,
}

impl SftpClient {
    /// 在已认证连接上打开 `sftp` 子系统；失败时通道已半开，由调用方关闭会话。
    pub async fn open(channel: Channel<russh::client::Msg>) -> Result<Self, VigilxError> {
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|error| {
                VigilxError::coded(
                    CODE_SSH_CHANNEL_FAILED,
                    format!("sftp subsystem request failed: {error}"),
                )
            })?;
        let session = SftpSession::new(channel.into_stream())
            .await
            .map_err(|error| map_client_error(error, "sftp handshake failed"))?;
        Ok(Self { session })
    }

    pub async fn read_dir(&self, path: &str) -> Result<Vec<SftpEntry>, VigilxError> {
        Ok(self
            .session
            .read_dir(path)
            .await
            .map_err(|error| map_client_error(error, "sftp read_dir failed"))?
            .map(|entry| {
                let metadata = entry.metadata();
                SftpEntry {
                    name: String::from_utf8_lossy(entry.file_name().as_ref()).to_string(),
                    kind: map_file_type(entry.file_type()),
                    size: metadata.size,
                    modified_unix_secs: metadata.mtime,
                }
            })
            .filter(|entry| entry.name != "." && entry.name != "..")
            .collect())
    }

    pub async fn mkdir(&self, path: &str) -> Result<(), VigilxError> {
        self.session
            .create_dir(path)
            .await
            .map_err(|error| map_client_error(error, "sftp mkdir failed"))
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), VigilxError> {
        self.session
            .rename(from, to)
            .await
            .map_err(|error| map_client_error(error, "sftp rename failed"))
    }

    pub async fn remove_file(&self, path: &str) -> Result<(), VigilxError> {
        self.session
            .remove_file(path)
            .await
            .map_err(|error| map_client_error(error, "sftp remove_file failed"))
    }

    pub async fn remove_dir(&self, path: &str) -> Result<(), VigilxError> {
        self.session
            .remove_dir(path)
            .await
            .map_err(|error| map_client_error(error, "sftp remove_dir failed"))
    }

    /// 整文件读取（远程编辑与测试夹具用）。
    pub async fn read_file(&self, path: &str) -> Result<Vec<u8>, VigilxError> {
        self.session
            .read(path)
            .await
            .map_err(|error| map_client_error(error, "sftp read_file failed"))
    }

    /// 限额读取：不依赖 stat（size 可能缺失 / 为 0 / 动态增长），最多读 max_bytes+1
    /// 字节判定截断；返回 (内容, 是否截断)。AI 工具 sftp.read 的安全边界。
    pub async fn read_file_capped(
        &self,
        path: &str,
        max_bytes: u64,
    ) -> Result<(Vec<u8>, bool), VigilxError> {
        use tokio::io::AsyncReadExt;
        let file = self
            .session
            .open(path)
            .await
            .map_err(|error| map_client_error(error, "sftp open failed"))?;
        let mut limited = file.take(max_bytes + 1);
        let mut buffer = Vec::new();
        limited.read_to_end(&mut buffer).await.map_err(|error| {
            VigilxError::coded(
                CODE_SFTP_OPERATION_FAILED,
                format!("sftp capped read failed: {error}"),
            )
        })?;
        limited.into_inner().close().await.map_err(|error| {
            VigilxError::coded(
                CODE_SFTP_OPERATION_FAILED,
                format!("sftp close failed: {error}"),
            )
        })?;
        let truncated = buffer.len() as u64 > max_bytes;
        if truncated {
            buffer.truncate(max_bytes as usize);
        }
        Ok((buffer, truncated))
    }

    /// 整文件写入（覆盖远端同名文件）。
    pub async fn write_file(&self, path: &str, bytes: &[u8]) -> Result<(), VigilxError> {
        self.session
            .write(path, bytes)
            .await
            .map_err(|error| map_client_error(error, "sftp write_file failed"))
    }

    /// 远端文件大小（进度与覆盖确认用）；缺失返回 None。
    pub async fn file_size(&self, path: &str) -> Result<Option<u64>, VigilxError> {
        Ok(self.file_metadata(path).await?.size)
    }

    /// 远端完整 metadata（续传身份与权限保留用）。
    pub async fn file_metadata(&self, path: &str) -> Result<Metadata, VigilxError> {
        self.session
            .metadata(path)
            .await
            .map_err(|error| map_client_error(error, "sftp metadata failed"))
    }

    pub async fn set_remote_metadata(
        &self,
        path: &str,
        metadata: FileAttributes,
    ) -> Result<(), VigilxError> {
        self.session
            .set_metadata(path, metadata)
            .await
            .map_err(|error| map_client_error(error, "sftp set metadata failed"))
    }

    /// 兼容不支持 setstat 的受限网关；返回 false 表示服务端声明不支持。
    async fn set_remote_metadata_compat(
        &self,
        path: &str,
        metadata: FileAttributes,
    ) -> Result<bool, VigilxError> {
        match self.session.set_metadata(path, metadata).await {
            Ok(()) => Ok(true),
            Err(SftpClientError::Status(status))
                if status.status_code == StatusCode::OpUnsupported =>
            {
                Ok(false)
            }
            Err(error) => Err(map_client_error(error, "sftp set metadata failed")),
        }
    }

    async fn read_remote_transfer_meta(
        &self,
        path: &str,
    ) -> Result<Option<TransferPartMeta>, VigilxError> {
        if !self.try_exists(path).await? {
            return Ok(None);
        }
        let raw = self.read_file(path).await?;
        Ok(serde_json::from_slice(&raw).ok())
    }

    /// 路径是否存在（`NoSuchFile` 为 false，其他错误原样抛出）。
    pub async fn try_exists(&self, path: &str) -> Result<bool, VigilxError> {
        match self.session.metadata(path).await {
            Ok(_) => Ok(true),
            Err(SftpClientError::Status(status))
                if status.status_code == russh_sftp::protocol::StatusCode::NoSuchFile =>
            {
                Ok(false)
            }
            Err(error) => Err(map_client_error(error, "sftp metadata failed")),
        }
    }

    /// 校验下载分片是否仍可用；返回续传偏移。
    pub async fn download_resume_offset(
        &self,
        remote_path: &str,
        local_path: &std::path::Path,
    ) -> Result<Option<u64>, VigilxError> {
        let sidecar = download_meta_path(local_path);
        let Some(meta) = read_transfer_meta(&sidecar).await? else {
            return Ok(None);
        };
        let remote = self.file_metadata(remote_path).await?;
        let (mtime_secs, mtime_nanos) = remote_identity_time(&remote);
        let part = download_part_path(local_path);
        let valid = transfer_meta_matches(
            &meta,
            remote_path,
            remote.size.unwrap_or_default(),
            mtime_secs,
            mtime_nanos,
        ) && part.is_file();
        if !valid {
            return Ok(None);
        }
        let size = tokio::fs::metadata(&part)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("part metadata: {error}")))?
            .len();
        let total = remote.size.unwrap_or_default();
        if size > total {
            return Ok(None);
        }
        Ok(Some(size))
    }

    /// 校验上传分片是否仍可用；返回续传偏移。
    pub async fn upload_resume_offset(
        &self,
        local_path: &std::path::Path,
        remote_path: &str,
    ) -> Result<Option<u64>, VigilxError> {
        let sidecar = upload_meta_path(remote_path);
        let Some(meta) = self.read_remote_transfer_meta(&sidecar).await? else {
            return Ok(None);
        };
        let local = tokio::fs::metadata(local_path)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local metadata: {error}")))?;
        let (mtime_secs, mtime_nanos) = local_identity_time(&local);
        let valid = transfer_meta_matches(&meta, remote_path, local.len(), mtime_secs, mtime_nanos);
        if !valid || !self.try_exists(&upload_part_path(remote_path)).await? {
            return Ok(None);
        }
        let size = self
            .file_metadata(&upload_part_path(remote_path))
            .await?
            .size
            .unwrap_or_default();
        if size > local.len() {
            return Ok(None);
        }
        Ok(Some(size))
    }

    /// 分块下载；中断保留 `.vigilx-part`，再次调用自动校验并续传。
    pub async fn download_to_file(
        &self,
        remote_path: &str,
        local_path: &std::path::Path,
        on_progress: &(dyn Fn(u64, Option<u64>) + Send + Sync),
        cancelled: &AtomicBool,
    ) -> Result<u64, VigilxError> {
        use std::io::{Seek, Write};
        use tokio::io::{AsyncReadExt, AsyncSeekExt};
        let remote_meta = self.file_metadata(remote_path).await?;
        let Some(total) = remote_meta.size else {
            return Err(VigilxError::coded(
                CODE_SFTP_OPERATION_FAILED,
                "remote size is unavailable; refusing to start transfer",
            ));
        };
        let part = download_part_path(local_path);
        let sidecar = download_meta_path(local_path);
        if let Some(parent) = local_path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| VigilxError::coded(CODE_IO, format!("create parent: {error}")))?;
        }
        let mut offset = 0u64;
        if self
            .download_resume_offset(remote_path, local_path)
            .await?
            .is_some()
        {
            offset = tokio::fs::metadata(&part)
                .await
                .map_err(|error| VigilxError::coded(CODE_IO, format!("part metadata: {error}")))?
                .len();
        } else {
            remove_optional_file(&part).await?;
            remove_optional_file(&sidecar).await?;
            std::fs::OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&part)
                .map_err(|error| {
                    VigilxError::coded(CODE_IO, format!("local part reset: {error}"))
                })?;
            let meta = transfer_meta(
                "download",
                remote_path,
                total,
                remote_identity_time(&remote_meta).0,
                remote_identity_time(&remote_meta).1,
                remote_meta.permissions,
            );
            write_transfer_meta(&sidecar, &meta).await?;
        }

        let mut remote = self
            .session
            .open(remote_path)
            .await
            .map_err(|error| map_client_error(error, "sftp open for download"))?;
        let mut local = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&part)
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local part: {error}")))?;
        local
            .seek(std::io::SeekFrom::Start(offset))
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local seek: {error}")))?;
        remote
            .seek(std::io::SeekFrom::Start(offset))
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("remote seek: {error}")))?;

        let mut done = offset;
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            if cancelled.load(Ordering::Relaxed) {
                remote.close().await.map_err(|error| {
                    VigilxError::coded(CODE_IO, format!("remote close: {error}"))
                })?;
                local.flush().map_err(|error| {
                    VigilxError::coded(CODE_IO, format!("local flush: {error}"))
                })?;
                local
                    .sync_all()
                    .map_err(|error| VigilxError::coded(CODE_IO, format!("local sync: {error}")))?;
                return Err(VigilxError::coded(
                    CODE_SFTP_CANCELLED,
                    "transfer cancelled",
                ));
            }
            let read = remote.read(&mut chunk).await.map_err(|error| {
                VigilxError::coded(CODE_IO, format!("remote chunk read: {error}"))
            })?;
            if read == 0 {
                if done != total {
                    return Err(VigilxError::coded(
                        CODE_SFTP_OPERATION_FAILED,
                        format!("remote ended at {done} of {total} bytes"),
                    ));
                }
                break;
            }
            if done > total {
                return Err(VigilxError::coded(
                    CODE_SFTP_OPERATION_FAILED,
                    format!("remote grew beyond {total} bytes"),
                ));
            }
            local
                .write_all(&chunk[..read])
                .map_err(|error| VigilxError::coded(CODE_IO, format!("local write: {error}")))?;
            done += read as u64;
            on_progress(done, Some(total));
        }

        remote
            .close()
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("sftp close failed: {error}")))?;
        local
            .flush()
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local flush: {error}")))?;
        local
            .sync_all()
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local sync: {error}")))?;
        apply_local_permissions(&part, remote_meta.permissions)?;
        tokio::fs::remove_file(&sidecar)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("meta cleanup: {error}")))?;
        if tokio::fs::try_exists(local_path)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("final stat: {error}")))?
        {
            tokio::fs::remove_file(local_path)
                .await
                .map_err(|error| VigilxError::coded(CODE_IO, format!("final cleanup: {error}")))?;
        }
        tokio::fs::rename(&part, local_path)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("publish download: {error}")))?;
        Ok(done)
    }

    /// 分块上传；中断保留 `.vigilx-part`，再次调用自动校验并续传。
    pub async fn upload_from_file(
        &self,
        local_path: &std::path::Path,
        remote_path: &str,
        on_progress: &(dyn Fn(u64, Option<u64>) + Send + Sync),
        cancelled: &AtomicBool,
    ) -> Result<u64, VigilxError> {
        use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
        let local_meta = tokio::fs::metadata(local_path)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local metadata: {error}")))?;
        let total = local_meta.len();
        let desired_permission_mode = local_permission_mode(&local_meta);
        let part = upload_part_path(remote_path);
        let sidecar = upload_meta_path(remote_path);
        let mut offset = 0u64;
        if self
            .upload_resume_offset(local_path, remote_path)
            .await?
            .is_some()
        {
            offset = self.file_metadata(&part).await?.size.unwrap_or_default();
            if offset > total {
                return Err(VigilxError::coded(
                    CODE_SFTP_OPERATION_FAILED,
                    format!("part size {offset} exceeds source size {total}"),
                ));
            }
        } else {
            if self.try_exists(&part).await? {
                self.remove_file(&part).await?;
            }
            if self.try_exists(&sidecar).await? {
                self.remove_file(&sidecar).await?;
            }
        }
        let meta = transfer_meta(
            "upload",
            remote_path,
            total,
            local_identity_time(&local_meta).0,
            local_identity_time(&local_meta).1,
            Some(desired_permission_mode),
        );
        let raw = serde_json::to_string(&meta)
            .map_err(|error| VigilxError::coded(CODE_IO, format!("transfer meta: {error}")))?;
        self.write_file(&sidecar, raw.as_bytes()).await?;

        let mut local = tokio::fs::File::open(local_path)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local open: {error}")))?;
        local
            .seek(std::io::SeekFrom::Start(offset))
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local seek: {error}")))?;
        let mut remote = match self
            .session
            .open_with_flags_and_attributes(
                &part,
                OpenFlags::CREATE | OpenFlags::WRITE,
                FileAttributes {
                    permissions: Some(0o600),
                    ..Default::default()
                },
            )
            .await
        {
            Ok(file) => file,
            Err(error) if is_permission_denied(&error) => {
                let repaired = self
                    .set_remote_metadata_compat(
                        &part,
                        FileAttributes {
                            permissions: Some(0o600),
                            ..Default::default()
                        },
                    )
                    .await?;
                if !repaired {
                    self.remove_file(&part).await?;
                    offset = 0;
                    local
                        .seek(std::io::SeekFrom::Start(0))
                        .await
                        .map_err(|error| {
                            VigilxError::coded(CODE_IO, format!("local reset seek: {error}"))
                        })?;
                }
                let desired_permissions = if repaired {
                    Some(0o600)
                } else {
                    Some(desired_permission_mode)
                };
                self.session
                    .open_with_flags_and_attributes(
                        &part,
                        OpenFlags::CREATE | OpenFlags::WRITE,
                        FileAttributes {
                            permissions: desired_permissions,
                            ..Default::default()
                        },
                    )
                    .await
                    .map_err(|error| map_client_error(error, "sftp reopen for upload"))?
            }
            Err(error) => return Err(map_client_error(error, "sftp open for upload")),
        };
        remote
            .seek(std::io::SeekFrom::Start(offset))
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("remote seek: {error}")))?;

        let mut done = offset;
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            if cancelled.load(Ordering::Relaxed) {
                remote.shutdown().await.map_err(|error| {
                    VigilxError::coded(CODE_IO, format!("remote shutdown: {error}"))
                })?;
                return Err(VigilxError::coded(
                    CODE_SFTP_CANCELLED,
                    "transfer cancelled",
                ));
            }
            let read = local.read(&mut chunk).await.map_err(|error| {
                VigilxError::coded(CODE_IO, format!("local chunk read: {error}"))
            })?;
            if read == 0 {
                if done != total {
                    return Err(VigilxError::coded(
                        CODE_SFTP_OPERATION_FAILED,
                        format!("local source ended at {done} of {total} bytes"),
                    ));
                }
                break;
            }
            if done > total {
                return Err(VigilxError::coded(
                    CODE_SFTP_OPERATION_FAILED,
                    format!("local source grew beyond {total} bytes"),
                ));
            }
            remote.write_all(&chunk[..read]).await.map_err(|error| {
                VigilxError::coded(CODE_IO, format!("remote chunk write: {error}"))
            })?;
            done += read as u64;
            on_progress(done, Some(done));
        }

        remote.shutdown().await.map_err(|error| {
            VigilxError::coded(CODE_IO, format!("remote shutdown failed: {error}"))
        })?;
        let current_permissions = self
            .file_metadata(&part)
            .await?
            .permissions
            .map(|mode| mode & 0o777);
        if current_permissions != Some(desired_permission_mode) {
            self.set_remote_metadata(
                &part,
                FileAttributes {
                    permissions: Some(desired_permission_mode),
                    ..Default::default()
                },
            )
            .await?;
        }
        if self.try_exists(remote_path).await? {
            self.remove_file(remote_path).await?;
        }
        self.rename(&part, remote_path).await?;
        self.remove_file(&sidecar).await?;
        Ok(done)
    }

    /// 服务器端 home 目录（展开 `.`），用作双栏初始路径。
    pub async fn home(&self) -> Result<String, VigilxError> {
        let expanded = self
            .session
            .expand_path(".")
            .await
            .map_err(|error| map_client_error(error, "sftp expand_path failed"))?;
        Ok(expanded
            .map(|path| String::from_utf8_lossy(path.as_ref()).to_string())
            .unwrap_or_else(|| "/".to_string()))
    }

    pub async fn close(&self) -> Result<(), VigilxError> {
        self.session
            .close()
            .await
            .map_err(|error| map_client_error(error, "sftp close failed"))
    }
}

fn map_file_type(file_type: FileType) -> SftpEntryKind {
    match file_type {
        FileType::Dir => SftpEntryKind::Dir,
        FileType::File => SftpEntryKind::File,
        FileType::Symlink => SftpEntryKind::Symlink,
        FileType::Other => SftpEntryKind::Other,
    }
}

fn map_client_error(error: SftpClientError, context: &'static str) -> VigilxError {
    VigilxError::coded(CODE_SFTP_OPERATION_FAILED, format!("{context}: {error}"))
}

fn is_permission_denied(error: &SftpClientError) -> bool {
    matches!(
        error,
        SftpClientError::Status(status)
            if status.status_code == StatusCode::PermissionDenied
    )
}

fn path_leaf(path: &std::path::Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "transfer".to_string())
}

fn download_part_path(local_path: &std::path::Path) -> std::path::PathBuf {
    local_path.with_file_name(format!("{}.vigilx-part", path_leaf(local_path)))
}

fn download_meta_path(local_path: &std::path::Path) -> std::path::PathBuf {
    local_path.with_file_name(format!("{}.vigilx-meta.json", path_leaf(local_path)))
}

fn upload_part_path(remote_path: &str) -> String {
    format!("{remote_path}.vigilx-part")
}

fn upload_meta_path(remote_path: &str) -> String {
    format!("{remote_path}.vigilx-meta.json")
}

fn transfer_meta(
    kind: &str,
    target_path: &str,
    source_size: u64,
    source_mtime_secs: u64,
    source_mtime_nanos: u32,
    permissions: Option<u32>,
) -> TransferPartMeta {
    TransferPartMeta {
        kind: kind.to_string(),
        target_path: target_path.to_string(),
        source_size,
        source_mtime_secs,
        source_mtime_nanos,
        permissions,
    }
}

fn transfer_meta_matches(
    meta: &TransferPartMeta,
    target_path: &str,
    source_size: u64,
    source_mtime_secs: u64,
    source_mtime_nanos: u32,
) -> bool {
    meta.target_path == target_path
        && meta.source_size == source_size
        && meta.source_mtime_secs == source_mtime_secs
        && meta.source_mtime_nanos == source_mtime_nanos
}

fn remote_identity_time(meta: &Metadata) -> (u64, u32) {
    (u64::from(meta.mtime.unwrap_or_default()), 0)
}

fn local_identity_time(meta: &std::fs::Metadata) -> (u64, u32) {
    match meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
    {
        Some(duration) => (duration.as_secs(), duration.subsec_nanos()),
        None => (0, 0),
    }
}

fn local_permission_mode(meta: &std::fs::Metadata) -> u32 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o777
    }
    #[cfg(windows)]
    {
        if meta.permissions().readonly() {
            0o444
        } else {
            0o644
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        0o644
    }
}

fn apply_local_permissions(
    path: &std::path::Path,
    remote_permissions: Option<u32>,
) -> Result<(), VigilxError> {
    let mode = remote_permissions.unwrap_or(0o644) & 0o777;
    #[cfg(windows)]
    {
        let _ = path;
    }
    #[cfg(windows)]
    {
        let _ = mode;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let permissions = std::fs::Permissions::from_mode(mode);
        std::fs::set_permissions(path, permissions)
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local permissions: {error}")))?;
        Ok(())
    }
    #[cfg(windows)]
    {
        Ok(())
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = path;
        let _ = mode;
        Ok(())
    }
}

async fn read_transfer_meta(
    path: &std::path::Path,
) -> Result<Option<TransferPartMeta>, VigilxError> {
    match tokio::fs::read_to_string(path).await {
        Ok(raw) => Ok(serde_json::from_str(&raw).ok()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(VigilxError::coded(
            CODE_IO,
            format!("transfer meta read: {error}"),
        )),
    }
}

async fn write_transfer_meta(
    path: &std::path::Path,
    meta: &TransferPartMeta,
) -> Result<(), VigilxError> {
    let raw = serde_json::to_string_pretty(meta)
        .map_err(|error| VigilxError::coded(CODE_IO, format!("transfer meta: {error}")))?;
    tokio::fs::write(path, raw)
        .await
        .map_err(|error| VigilxError::coded(CODE_IO, format!("transfer meta write: {error}")))
}

async fn remove_optional_file(path: &std::path::Path) -> Result<(), VigilxError> {
    match tokio::fs::remove_file(path).await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(VigilxError::coded(
            CODE_IO,
            format!("optional cleanup: {error}"),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh_sftp::protocol::{Status, StatusCode};

    #[test]
    fn maps_sftp_file_types_to_ipc_entry_kinds() {
        assert_eq!(map_file_type(FileType::Dir), SftpEntryKind::Dir);
        assert_eq!(map_file_type(FileType::File), SftpEntryKind::File);
        assert_eq!(map_file_type(FileType::Symlink), SftpEntryKind::Symlink);
        assert_eq!(map_file_type(FileType::Other), SftpEntryKind::Other);
    }

    #[test]
    fn maps_sftp_status_to_a_stable_operation_error() {
        let error = map_client_error(
            SftpClientError::Status(Status {
                id: 7,
                status_code: StatusCode::Failure,
                error_message: "disk failure".to_string(),
                language_tag: "en-US".to_string(),
            }),
            "sftp metadata failed",
        );
        assert_eq!(error.code(), CODE_SFTP_OPERATION_FAILED);
        let serialized = serde_json::to_value(&error).expect("serialize error");
        assert_eq!(serialized["code"], CODE_SFTP_OPERATION_FAILED);
        assert!(serialized["message"]
            .as_str()
            .expect("message")
            .contains("disk failure"));
    }

    #[test]
    fn derives_unique_upload_sidecars_for_different_targets() {
        assert_ne!(
            upload_meta_path("/one/target.bin"),
            upload_meta_path("/two/target.bin")
        );
    }
}
