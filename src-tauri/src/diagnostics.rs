//! 诊断日志（PRD-SET-005）：默认关闭；开启后追加到 `app_local_data_dir/diagnostics/vigilx.log`。
//! 关闭态零写入（不创建文件）；只记录生命周期事件，消息经审计同款脱敏；超过上限轮转并保留 1 份。
use std::{
    fs::{File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use ts_rs::TS;
use vigilx_core::error::{VigilxError, CODE_IO};

pub const DEFAULT_MAX_BYTES: u64 = 5 * 1024 * 1024;
/// 保留时长（PRD-SET-005）：超期的当前 / 轮转日志在启动与开启时清理。
pub const DEFAULT_RETENTION_SECS: u64 = 7 * 24 * 60 * 60;
/// 开启态下的保留时长检查间隔（避免每行都 stat）。
pub const PRUNE_INTERVAL_SECS: u64 = 60 * 60;
pub const LOG_FILE_NAME: &str = "vigilx.log";
pub const ROTATED_FILE_NAME: &str = "vigilx.log.1";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct DiagnosticsStatus {
    pub enabled: bool,
    pub path: String,
    #[ts(type = "number")]
    pub size_bytes: u64,
    pub rotated: bool,
}

struct Inner {
    file: Option<File>,
    written: u64,
    enabled: bool,
    /// 上次保留时长检查（unix 秒）；0 表示下次写入时立即检查。
    last_prune_secs: u64,
    /// 当前文件中最旧记录的时间（unix 秒）；开启时取文件 mtime，轮转/重建后重置为 now。
    oldest_record_secs: u64,
}

pub struct Diagnostics {
    dir: PathBuf,
    max_bytes: u64,
    retention_secs: u64,
    inner: Mutex<Inner>,
}

fn io_error(context: &str, error: std::io::Error) -> VigilxError {
    VigilxError::coded(CODE_IO, format!("{context}: {error}"))
}

fn lock_error(error: std::sync::PoisonError<std::sync::MutexGuard<'_, Inner>>) -> VigilxError {
    VigilxError::Internal(error.to_string())
}

impl Diagnostics {
    pub fn open(dir: &Path) -> Result<Self, VigilxError> {
        Self::open_with_limit(dir, DEFAULT_MAX_BYTES)
    }

    /// 测试用：自定义轮转上限。目录会创建，但日志文件只在开启后才创建。
    pub fn open_with_limit(dir: &Path, max_bytes: u64) -> Result<Self, VigilxError> {
        Self::open_with_policy(dir, max_bytes, DEFAULT_RETENTION_SECS)
    }

    /// 完整策略：轮转上限 + 保留时长；启动时清理超期文件。
    pub fn open_with_policy(
        dir: &Path,
        max_bytes: u64,
        retention_secs: u64,
    ) -> Result<Self, VigilxError> {
        std::fs::create_dir_all(dir).map_err(|error| io_error("diagnostics dir", error))?;
        let diagnostics = Self {
            dir: dir.to_path_buf(),
            max_bytes,
            retention_secs,
            inner: Mutex::new(Inner {
                file: None,
                written: 0,
                enabled: false,
                last_prune_secs: 0,
                oldest_record_secs: 0,
            }),
        };
        diagnostics.prune_expired_files()?;
        Ok(diagnostics)
    }

    /// 关闭态：按文件 mtime 删除超期的当前 / 轮转日志。
    fn prune_expired_files(&self) -> Result<(), VigilxError> {
        let mut inner = self.inner.lock().map_err(lock_error)?;
        if inner.enabled {
            return Ok(());
        }
        inner.file = None;
        self.remove_expired_files_on_disk()
    }

    /// 按磁盘 mtime 删除超期文件（调用方保证没有打开的句柄）。
    fn remove_expired_files_on_disk(&self) -> Result<(), VigilxError> {
        let now = SystemTime::now();
        for path in [self.rotated_path(), self.path()] {
            let metadata = match std::fs::metadata(&path) {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(io_error("diagnostics prune stat", error)),
            };
            let expired = metadata
                .modified()
                .ok()
                .and_then(|modified| now.duration_since(modified).ok())
                .map(|age| age.as_secs() > self.retention_secs)
                .unwrap_or(false);
            if expired {
                std::fs::remove_file(&path)
                    .map_err(|error| io_error("diagnostics prune", error))?;
            }
        }
        Ok(())
    }

    /// 开启态（持锁）保留时长清理：轮转文件按 mtime；当前文件按最旧记录时间，超期则重建空文件。
    fn prune_expired_locked(&self, inner: &mut Inner, now: u64) -> Result<(), VigilxError> {
        match std::fs::metadata(self.rotated_path()) {
            Ok(metadata) => {
                let expired = metadata
                    .modified()
                    .ok()
                    .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
                    .map(|modified| now.saturating_sub(modified.as_secs()) > self.retention_secs)
                    .unwrap_or(false);
                if expired {
                    std::fs::remove_file(self.rotated_path())
                        .map_err(|error| io_error("diagnostics prune", error))?;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(io_error("diagnostics prune stat", error)),
        }
        if inner.written > 0 && now.saturating_sub(inner.oldest_record_secs) > self.retention_secs {
            inner.file = None;
            std::fs::remove_file(self.path())
                .map_err(|error| io_error("diagnostics prune current", error))?;
            let (file, written) = self.open_log(true)?;
            inner.file = Some(file);
            inner.written = written;
            inner.oldest_record_secs = now;
        }
        Ok(())
    }

    fn now_secs() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_secs())
            .unwrap_or_default()
    }

    pub fn path(&self) -> PathBuf {
        self.dir.join(LOG_FILE_NAME)
    }

    fn rotated_path(&self) -> PathBuf {
        self.dir.join(ROTATED_FILE_NAME)
    }

    fn open_log(&self, truncate: bool) -> Result<(File, u64), VigilxError> {
        let mut options = OpenOptions::new();
        options.create(true);
        if truncate {
            options.write(true).truncate(true);
        } else {
            options.append(true);
        }
        let file = options
            .open(self.path())
            .map_err(|error| io_error("diagnostics open", error))?;
        let written = if truncate {
            0
        } else {
            file.metadata().map(|meta| meta.len()).unwrap_or(0)
        };
        Ok((file, written))
    }

    /// 开关：关闭时刷盘并释放句柄，此后 `log` 为空操作；开启时按需创建文件。
    pub fn set_enabled(&self, enabled: bool) -> Result<(), VigilxError> {
        // 清理超期文件必须在加锁前完成：prune 内部会短暂加锁，持锁调用会自锁死。
        if enabled && !self.enabled() {
            self.prune_expired_files()?;
        }
        let mut inner = self.inner.lock().map_err(lock_error)?;
        if enabled == inner.enabled {
            return Ok(());
        }
        if enabled {
            let (file, written) = self.open_log(false)?;
            let oldest = std::fs::metadata(self.path())
                .ok()
                .and_then(|meta| meta.modified().ok())
                .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
                .map(|duration| duration.as_secs())
                .unwrap_or_else(Self::now_secs);
            inner.file = Some(file);
            inner.written = written;
            inner.enabled = true;
            inner.oldest_record_secs = if written > 0 {
                oldest
            } else {
                Self::now_secs()
            };
            // 下次写入时立即做一次保留时长检查（覆盖上次运行留下的旧轮转文件）。
            inner.last_prune_secs = 0;
            return Ok(());
        }
        if let Some(mut file) = inner.file.take() {
            file.flush()
                .map_err(|error| io_error("diagnostics flush", error))?;
        }
        inner.enabled = false;
        Ok(())
    }

    pub fn enabled(&self) -> bool {
        self.inner
            .lock()
            .map(|inner| inner.enabled)
            .unwrap_or(false)
    }

    /// 写一行；关闭态直接返回。消息先脱敏再落盘。
    pub fn log(&self, level: &str, target: &str, message: &str) -> Result<(), VigilxError> {
        let mut inner = self.inner.lock().map_err(lock_error)?;
        if !inner.enabled {
            return Ok(());
        }
        let now = Self::now_secs();
        if inner.last_prune_secs == 0
            || now.saturating_sub(inner.last_prune_secs) > PRUNE_INTERVAL_SECS
        {
            self.prune_expired_locked(&mut inner, now)?;
            inner.last_prune_secs = now;
        }
        let safe = crate::audit::redact_command_for_audit(message);
        let ts = now;
        let line = format!("{ts}\t{level}\t{target}\t{safe}\n");
        if inner.written > 0 && inner.written + line.len() as u64 > self.max_bytes {
            inner.file = None;
            let _ = std::fs::remove_file(self.rotated_path());
            std::fs::rename(self.path(), self.rotated_path())
                .map_err(|error| io_error("diagnostics rotate", error))?;
            let (file, written) = self.open_log(true)?;
            inner.file = Some(file);
            inner.written = written;
            inner.oldest_record_secs = now;
        }
        let Some(file) = inner.file.as_mut() else {
            return Ok(());
        };
        file.write_all(line.as_bytes())
            .map_err(|error| io_error("diagnostics write", error))?;
        inner.written += line.len() as u64;
        Ok(())
    }

    /// 清空当前与轮转文件；若开启则重新建空文件。
    pub fn clear(&self) -> Result<(), VigilxError> {
        let mut inner = self.inner.lock().map_err(lock_error)?;
        inner.file = None;
        for path in [self.path(), self.rotated_path()] {
            match std::fs::remove_file(&path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(io_error("diagnostics clear", error)),
            }
        }
        inner.written = 0;
        if inner.enabled {
            let (file, written) = self.open_log(true)?;
            inner.file = Some(file);
            inner.written = written;
            inner.oldest_record_secs = Self::now_secs();
        }
        Ok(())
    }

    #[cfg(test)]
    fn age_records_for_test(&self, secs: u64) {
        let mut inner = self.inner.lock().expect("lock");
        inner.oldest_record_secs = inner.oldest_record_secs.saturating_sub(secs);
        inner.last_prune_secs = 0;
    }

    pub fn status(&self) -> DiagnosticsStatus {
        let (enabled, written) = self
            .inner
            .lock()
            .map(|inner| (inner.enabled, inner.written))
            .unwrap_or((false, 0));
        let size = if enabled {
            written
        } else {
            std::fs::metadata(self.path())
                .map(|meta| meta.len())
                .unwrap_or(0)
        };
        DiagnosticsStatus {
            enabled,
            path: self.path().to_string_lossy().into_owned(),
            size_bytes: size,
            rotated: self.rotated_path().exists(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vigilx-diag-{tag}-{unique}"));
        std::fs::create_dir_all(&dir).expect("建临时目录");
        dir
    }

    #[test]
    fn disabled_by_default_and_writes_nothing() {
        let dir = temp_dir("off");
        let diagnostics = Diagnostics::open(&dir).expect("open");
        assert!(!diagnostics.enabled());
        diagnostics.log("INFO", "test", "hello").expect("log no-op");
        assert!(!diagnostics.path().exists(), "关闭态不得创建日志文件");
        let status = diagnostics.status();
        assert!(!status.enabled);
        assert_eq!(status.size_bytes, 0);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn enabled_writes_redacted_lines_and_clear_removes_them() {
        let dir = temp_dir("on");
        let diagnostics = Diagnostics::open(&dir).expect("open");
        diagnostics.set_enabled(true).expect("enable");
        diagnostics
            .log("INFO", "session", "connect host=example --password=hunter2")
            .expect("write");
        let text = std::fs::read_to_string(diagnostics.path()).expect("read log");
        assert!(text.contains("INFO\tsession\t"));
        assert!(!text.contains("hunter2"), "凭据必须脱敏");
        assert!(text.contains("<redacted>"));

        diagnostics.clear().expect("clear");
        assert_eq!(
            std::fs::metadata(diagnostics.path()).expect("stat").len(),
            0
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rotates_when_exceeding_the_limit_and_keeps_one_backup() {
        let dir = temp_dir("rotate");
        let diagnostics = Diagnostics::open_with_limit(&dir, 64).expect("open");
        diagnostics.set_enabled(true).expect("enable");
        for index in 0..2 {
            diagnostics
                .log(
                    "INFO",
                    "rotate",
                    &format!("line {index} {}", "x".repeat(20)),
                )
                .expect("write");
        }
        let rotated = std::fs::read_to_string(diagnostics.rotated_path()).expect("read rotated");
        assert!(rotated.contains("line 0"));
        let current = std::fs::read_to_string(diagnostics.path()).expect("read current");
        assert!(current.contains("line 1"));
        assert!(diagnostics.status().rotated);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn disabling_flushes_and_stops_writes() {
        let dir = temp_dir("flush");
        let diagnostics = Diagnostics::open(&dir).expect("open");
        diagnostics.set_enabled(true).expect("enable");
        diagnostics.log("INFO", "t", "before").expect("write");
        diagnostics.set_enabled(false).expect("disable");
        diagnostics.log("INFO", "t", "after").expect("no-op");
        let text = std::fs::read_to_string(diagnostics.path()).expect("read");
        assert!(text.contains("before"));
        assert!(!text.contains("after"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn prunes_logs_older_than_the_retention_window_on_open_and_enable() {
        let dir = temp_dir("retention");
        let old = SystemTime::now() - std::time::Duration::from_secs(48 * 3600);
        for name in [LOG_FILE_NAME, ROTATED_FILE_NAME] {
            let path = dir.join(name);
            let file = File::create(&path).expect("建旧日志");
            file.set_modified(old).expect("回拨 mtime");
        }
        let diagnostics = Diagnostics::open_with_policy(&dir, 1024 * 1024, 3600).expect("open");
        assert!(!diagnostics.path().exists(), "超期当前日志应在启动时清理");
        assert!(
            !diagnostics.rotated_path().exists(),
            "超期轮转日志应在启动时清理"
        );

        // 开启前再次超期的文件同样被清理
        let stale = File::create(diagnostics.rotated_path()).expect("建新轮转");
        stale.set_modified(old).expect("回拨 mtime");
        drop(stale);
        diagnostics.set_enabled(true).expect("enable");
        assert!(!diagnostics.rotated_path().exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn prunes_stale_rotated_log_while_enabled() {
        let dir = temp_dir("retention-on");
        let diagnostics = Diagnostics::open_with_policy(&dir, 1024 * 1024, 3600).expect("open");
        diagnostics.set_enabled(true).expect("enable");
        let old = SystemTime::now() - std::time::Duration::from_secs(48 * 3600);
        let stale = File::create(diagnostics.rotated_path()).expect("建旧轮转");
        stale.set_modified(old).expect("回拨 mtime");
        drop(stale);

        // 开启态下首次写入触发保留时长检查：超期轮转文件被清理，当前文件不受影响
        diagnostics.log("INFO", "t", "after enable").expect("write");
        assert!(
            !diagnostics.rotated_path().exists(),
            "开启态也必须清理超期轮转文件"
        );
        assert!(diagnostics.path().exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rebuilds_active_file_when_its_oldest_record_exceeds_retention() {
        let dir = temp_dir("retention-active");
        let diagnostics = Diagnostics::open_with_policy(&dir, 1024 * 1024, 3600).expect("open");
        diagnostics.set_enabled(true).expect("enable");
        diagnostics.log("INFO", "t", "old record").expect("write");
        assert!(std::fs::read_to_string(diagnostics.path())
            .unwrap()
            .contains("old record"));

        diagnostics.age_records_for_test(48 * 3600);
        diagnostics.log("INFO", "t", "fresh record").expect("write");
        let text = std::fs::read_to_string(diagnostics.path()).expect("read");
        assert!(!text.contains("old record"), "超过保留时长的记录必须被清理");
        assert!(text.contains("fresh record"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
