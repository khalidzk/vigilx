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

/// 生成 `command_exec` 审计详情；命令经脱敏（凭据模式掩码 + 长度截断）。
pub fn exec_audit_detail(
    command: &str,
    exit_code: Option<u32>,
    duration_ms: u64,
    error_code: Option<&str>,
) -> serde_json::Value {
    let mut detail = serde_json::json!({
        "command": redact_command_for_audit(command),
        "exitCode": exit_code,
        "durationMs": duration_ms,
        "status": if error_code.is_some() { "error" } else { "ok" },
    });
    if let Some(code) = error_code {
        detail["error"] = serde_json::Value::String(code.to_string());
    }
    detail
}

/// 审计命令脱敏：掩码常见凭据模式并截断过长命令，避免明文凭据落入审计。
/// 审计与诊断日志共用的凭据脱敏：掩码常见凭据模式并截断过长内容。
pub(crate) fn redact_command_for_audit(command: &str) -> String {
    const MAX_LEN: usize = 512;
    let truncated = if command.len() > MAX_LEN {
        let mut end = MAX_LEN;
        while end > 0 && !command.is_char_boundary(end) {
            end -= 1;
        }
        format!("{}…[truncated]", &command[..end])
    } else {
        command.to_string()
    };
    let mut result = truncated;
    for prefix in [
        "--password=",
        "--passphrase=",
        "--secret=",
        "--token=",
        "--api-key=",
        "--apikey=",
        "PASSWORD=",
        "SECRET=",
        "TOKEN=",
        "API_KEY=",
        "AUTH=",
    ] {
        let mut search_from = 0;
        while let Some(relative) = result[search_from..].find(prefix) {
            let pos = search_from + relative;
            let value_start = pos + prefix.len();
            let value_end = result[value_start..]
                .find(|c: char| c.is_whitespace())
                .map(|offset| value_start + offset)
                .unwrap_or(result.len());
            result = format!(
                "{}<redacted>{}",
                &result[..value_start],
                &result[value_end..]
            );
            search_from = value_start + "<redacted>".len();
        }
    }
    result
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

    #[test]
    fn command_exec_entry_carries_exit_code_and_duration() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vigilx-audit-exec-test-{unique}"));
        std::fs::create_dir_all(&dir).expect("建临时目录");
        let path = dir.join("audit.jsonl");
        let logger = AuditLogger::open(&path).expect("打开审计文件");
        logger
            .append(
                "command_exec",
                "s-1",
                &json!({ "command": "true", "exitCode": 0, "durationMs": 42 }),
            )
            .expect("追加必须成功");

        let text = std::fs::read_to_string(&path).expect("读审计文件");
        let line: serde_json::Value = serde_json::from_str(text.trim()).expect("可解析 JSON");
        assert_eq!(line["action"], "command_exec");
        assert_eq!(line["detail"]["command"], "true");
        assert_eq!(line["detail"]["exitCode"], 0);
        assert_eq!(line["detail"]["durationMs"], 42);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn exec_audit_detail_masks_credentials_and_marks_error() {
        let detail = exec_audit_detail(
            "mysql --password=hunter2 -e 'SELECT 1'",
            None,
            120,
            Some("ssh.timeout"),
        );
        assert_eq!(detail["status"], "error");
        assert_eq!(detail["error"], "ssh.timeout");
        assert_eq!(detail["exitCode"], serde_json::Value::Null);
        let command = detail["command"].as_str().unwrap();
        assert!(!command.contains("hunter2"));
        assert!(command.contains("<redacted>"));

        let ok_detail = exec_audit_detail("uptime", Some(0), 42, None);
        assert_eq!(ok_detail["status"], "ok");
        assert_eq!(ok_detail["exitCode"], 0);
        assert_eq!(ok_detail["command"], "uptime");
    }

    #[test]
    fn redact_handles_multiple_occurrences_and_multibyte_boundaries() {
        let multi = redact_command_for_audit("TOKEN=abc --password=def ls");
        assert!(!multi.contains("abc"));
        assert!(!multi.contains("def"));
        assert!(multi.contains("<redacted>"));

        let long_command = format!("echo {} --token=leaked", "中".repeat(300));
        let redacted = redact_command_for_audit(&long_command);
        assert!(!redacted.contains("leaked"));

        let plain = redact_command_for_audit("ls -la /tmp");
        assert_eq!(plain, "ls -la /tmp");

        let trailing = redact_command_for_audit("export TOKEN=");
        assert!(trailing.ends_with("<redacted>"));

        let multibyte = redact_command_for_audit(&format!("{}中--token=leaked", "a".repeat(510)));
        assert!(!multibyte.contains("leaked"));
    }
}
