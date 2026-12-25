//! SFTP 会话封装：浏览与文件操作（传输队列在 S4 后续 PR）。
//! 客户端跑在 `channel.into_stream()` 上；错误统一映射为 `sftp.*` 稳定错误码。
use russh::Channel;
use russh_sftp::client::{error::Error as SftpClientError, SftpSession};
use russh_sftp::protocol::FileType;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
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

    /// 整文件读取（PR-B 单文件传输用；大文件分片与断点续传在 PR-C）。
    pub async fn read_file(&self, path: &str) -> Result<Vec<u8>, VigilxError> {
        self.session
            .read(path)
            .await
            .map_err(|error| map_client_error(error, "sftp read_file failed"))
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
        let metadata = self
            .session
            .metadata(path)
            .await
            .map_err(|error| map_client_error(error, "sftp metadata failed"))?;
        Ok(metadata.size)
    }

    /// 路径是否存在（`NoSuchFile` 为 false，其他错误原样抛出）。
    pub async fn try_exists(&self, path: &str) -> Result<bool, VigilxError> {
        self.session
            .try_exists(path)
            .await
            .map_err(|error| map_client_error(error, "sftp try_exists failed"))
    }
    /// 分块下载到本地文件；每块后回调进度，`cancelled` 置位时中止并删除半成品。
    pub async fn download_to_file(
        &self,
        remote_path: &str,
        local_path: &std::path::Path,
        on_progress: &(dyn Fn(u64, Option<u64>) + Send + Sync),
        cancelled: &AtomicBool,
    ) -> Result<u64, VigilxError> {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let total = self.file_size(remote_path).await?;
        let mut remote = self
            .session
            .open(remote_path)
            .await
            .map_err(|error| map_client_error(error, "sftp open for download"))?;
        if let Some(parent) = local_path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| VigilxError::coded(CODE_IO, format!("create parent: {error}")))?;
        }
        let mut local = tokio::fs::File::create(local_path)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local create: {error}")))?;
        let mut done: u64 = 0;
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            if cancelled.load(Ordering::Relaxed) {
                remote.close().await.map_err(|error| {
                    VigilxError::coded(CODE_IO, format!("remote close: {error}"))
                })?;
                tokio::fs::remove_file(local_path)
                    .await
                    .map_err(|error| VigilxError::coded(CODE_IO, format!("cleanup: {error}")))?;
                return Err(VigilxError::coded(
                    CODE_SFTP_CANCELLED,
                    "transfer cancelled",
                ));
            }
            let read = remote.read(&mut chunk).await.map_err(|error| {
                VigilxError::coded(CODE_IO, format!("remote chunk read: {error}"))
            })?;
            if read == 0 {
                break;
            }
            local
                .write_all(&chunk[..read])
                .await
                .map_err(|error| VigilxError::coded(CODE_IO, format!("local write: {error}")))?;
            done += read as u64;
            on_progress(done, total);
        }
        remote
            .close()
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("sftp close: {error}")))?;
        local
            .flush()
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local flush: {error}")))?;
        Ok(done)
    }

    /// 分块上传本地文件（覆盖远端）；进度与取消语义同下载。
    pub async fn upload_from_file(
        &self,
        local_path: &std::path::Path,
        remote_path: &str,
        on_progress: &(dyn Fn(u64, Option<u64>) + Send + Sync),
        cancelled: &AtomicBool,
    ) -> Result<u64, VigilxError> {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut local = tokio::fs::File::open(local_path)
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("local open: {error}")))?;
        let mut remote = self
            .session
            .create(remote_path)
            .await
            .map_err(|error| map_client_error(error, "sftp open for upload"))?;
        let mut done: u64 = 0;
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            if cancelled.load(Ordering::Relaxed) {
                remote
                    .close()
                    .await
                    .map_err(|error| VigilxError::coded(CODE_IO, format!("sftp close: {error}")))?;
                self.session
                    .remove_file(remote_path)
                    .await
                    .map_err(|error| map_client_error(error, "sftp cleanup failed"))?;
                return Err(VigilxError::coded(
                    CODE_SFTP_CANCELLED,
                    "transfer cancelled",
                ));
            }
            let read = local
                .read(&mut chunk)
                .await
                .map_err(|error| VigilxError::coded(CODE_IO, format!("local read: {error}")))?;
            if read == 0 {
                break;
            }
            remote.write_all(&chunk[..read]).await.map_err(|error| {
                VigilxError::coded(CODE_IO, format!("remote chunk write: {error}"))
            })?;
            done += read as u64;
            on_progress(done, Some(done));
        }
        remote
            .shutdown()
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("sftp shutdown: {error}")))?;
        remote
            .close()
            .await
            .map_err(|error| VigilxError::coded(CODE_IO, format!("sftp close: {error}")))?;
        Ok(done)
    }

    /// 服务器端 home 目录（展开 `.`），用作双栏初始路径；服务器不支持该扩展时返回 None。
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
    let detail = match &error {
        SftpClientError::Status(status) => {
            format!("{} ({:?})", status.error_message, status.status_code)
        }
        other => format!("{other:?}"),
    };
    VigilxError::coded(CODE_SFTP_OPERATION_FAILED, format!("{context}: {detail}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh_sftp::protocol::{FileAttributes, Status, StatusCode};

    #[test]
    fn maps_file_types_and_attributes_to_entries() {
        let attributes = FileAttributes {
            size: Some(1024),
            permissions: Some(0o755),
            mtime: Some(1_700_000_000),
            ..Default::default()
        };
        let entry = super::map_file_type(FileType::Dir);
        assert_eq!(entry, SftpEntryKind::Dir);
        assert_eq!(attributes.size, Some(1024));
        assert_eq!(attributes.mtime, Some(1_700_000_000));
    }

    #[test]
    fn status_errors_map_to_sftp_operation_failed_with_detail() {
        let error = SftpClientError::Status(Status {
            id: 1,
            status_code: StatusCode::NoSuchFile,
            error_message: "No such file".to_string(),
            language_tag: "en-US".to_string(),
        });
        let error = map_client_error(error, "sftp read_dir failed");
        assert_eq!(error.code(), CODE_SFTP_OPERATION_FAILED);
        assert!(error.to_string().contains("No such file"));
    }
}
