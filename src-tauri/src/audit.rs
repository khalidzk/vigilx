//! Append-only 审计日志（JSONL）：写入失败不阻断主流程，但必须可见（§3.5）。
use std::{
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use serde_json::json;
use tauri::{AppHandle, Emitter};
use vigilx_core::error::{VigilxError, CODE_IO};

/// 审计日志写手：单个进程内共享，JSONL 追加 + 健康标记 + 导出。
pub struct AuditLogger {
    file: Mutex<std::fs::File>,
    path: PathBuf,
    healthy: AtomicBool,
}

impl AuditLogger {
    pub fn open(path: &Path) -> Result<Self, VigilxError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| VigilxError::coded(CODE_IO, format!("audit dir: {error}")))?;
        }
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map_err(|error| VigilxError::coded(CODE_IO, format!("audit open: {error}")))?;
        Ok(Self {
            file: Mutex::new(file),
            path: path.to_path_buf(),
            healthy: AtomicBool::new(true),
        })
    }

    pub fn healthy(&self) -> bool {
        self.healthy.load(Ordering::Relaxed)
    }

    /// 追加一条审计事件；失败置 unhealthy 并返回错误（调用方负责让用户看见）。
    pub fn append(
        &self,
        action: &str,
        session_id: &str,
        detail: &serde_json::Value,
    ) -> Result<(), VigilxError> {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_secs())
            .unwrap_or_default();
        let line = json!({
            "ts": ts,
            "sessionId": session_id,
            "action": action,
            "detail": detail,
        });
        let mut file = self.file.lock().unwrap();
        writeln!(file, "{line}")
            .and_then(|_| file.flush())
            .map_err(|error| {
                self.healthy.store(false, Ordering::Relaxed);
                VigilxError::coded(CODE_IO, format!("audit append: {error}"))
            })
    }

    /// 导出审计日志到目标路径，返回复制的字节数。
    pub fn export_to(&self, target: &Path) -> Result<u64, VigilxError> {
        let bytes = std::fs::read(&self.path)
            .map_err(|error| VigilxError::coded(CODE_IO, format!("audit read: {error}")))?;
        std::fs::write(target, &bytes)
            .map_err(|error| VigilxError::coded(CODE_IO, format!("audit write: {error}")))?;
        Ok(bytes.len() as u64)
    }
}

/// 记录一条审计事件；失败时置 unhealthy 并广播 `audit://unhealthy`（状态栏告警的数据源）。
pub fn record(
    app: &AppHandle,
    audit: &AuditLogger,
    action: &str,
    session_id: &str,
    detail: serde_json::Value,
) {
    if audit.append(action, session_id, &detail).is_err() {
        let _ = app.emit("audit://unhealthy", true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_parseable_json_lines_and_exports_bytes() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vigilx-audit-test-{unique}"));
        std::fs::create_dir_all(&dir).expect("建临时目录");
        let path = dir.join("audit.jsonl");
        let logger = AuditLogger::open(&path).expect("打开审计文件");
        logger
            .append("file_upload", "s-1", &json!({ "path": "/a", "bytes": 3 }))
            .expect("追加必须成功");
        logger
            .append("session_open", "s-1", &json!({ "host": "127.0.0.1" }))
            .expect("追加必须成功");
        assert!(logger.healthy());

        let exported = dir.join("exported.jsonl");
        let bytes = logger.export_to(&exported).expect("导出必须成功");
        let text = std::fs::read_to_string(&exported).expect("读导出文件");
        let lines: Vec<serde_json::Value> = text
            .lines()
            .map(|line| serde_json::from_str(line).expect("每行必须可解析 JSON"))
            .collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["action"], "file_upload");
        assert_eq!(lines[1]["action"], "session_open");
        assert_eq!(lines[0]["sessionId"], "s-1");
        assert_eq!(bytes as usize, text.len());
        std::fs::remove_dir_all(&dir).ok();
    }
}
