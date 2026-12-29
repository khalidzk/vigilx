use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// SFTP 目录条目类型（Dir / File / Symlink / Other）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub enum SftpEntryKind {
    Dir,
    File,
    Symlink,
    Other,
}

/// 连接请求。**不实现 Debug**（含密码 / 口令），日志只允许打印 host/port/user。
#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ConnectRequest {
    pub host: String,
    pub port: u16,
    pub user: String,
    /// `password` | `keyboard-interactive` | `key` | `agent`
    pub auth_kind: String,
    /// 密码（password / keyboard-interactive）或私钥口令（key）
    pub secret: Option<String>,
    /// 私钥路径（key）
    pub key_path: Option<String>,
    /// SOCKS5 / HTTP CONNECT 代理（可选；当前支持无认证）
    pub proxy_kind: Option<String>,
    pub proxy_address: Option<String>,
    pub proxy_port: Option<u16>,
    /// 跳板链，按"离客户端最近 → 离目标最近"排序
    pub jump_hosts: Vec<ConnectHop>,
    /// 用户明确接受的新公钥；缺省视为未接受，兼容旧调用方。
    #[serde(default)]
    pub accepted_host_key: Option<String>,
}

/// 跳板链的一跳。
#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ConnectHop {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth_kind: String,
    pub secret: Option<String>,
    pub key_path: Option<String>,
}

/// 连接结果。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ConnectResult {
    pub session_id: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// 服务端公钥 OpenSSH 文本；TOFU 首次信任或变更校验后由 Rust 返回。
    #[serde(default)]
    pub host_key: Option<String>,
}

/// 一次 exec 的结果。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct SshExecResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<u32>,
    #[ts(type = "number")]
    pub duration_ms: u64,
}

/// PTY 打开结果。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct PtyOpened {
    #[ts(type = "number")]
    pub channel_id: u64,
}

/// SFTP 会话打开结果。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct SftpOpened {
    #[ts(type = "number")]
    pub sftp_id: u64,
}

/// `terminal://output` 事件载荷；二进制安全（base64），由前端解码后写入 xterm。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct SshOutputEvent {
    #[ts(type = "number")]
    pub channel_id: u64,
    pub data_base64: String,
    pub stderr: bool,
}

/// `terminal://closed` 事件载荷。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct SshClosedEvent {
    #[ts(type = "number")]
    pub channel_id: u64,
    pub exit_code: Option<u32>,
}

/// 应用元信息，`app_info` command 返回。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub platform: String,
    pub profile: String,
}

impl AppInfo {
    pub fn current() -> Self {
        let version = option_env!("VIGILX_BUILD_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"));
        Self {
            name: env!("CARGO_PKG_NAME").to_string(),
            version: version.to_string(),
            platform: std::env::consts::OS.to_string(),
            profile: if cfg!(debug_assertions) {
                "debug"
            } else {
                "release"
            }
            .to_string(),
        }
    }
}

/// 一次文件传输的实时状态（`sftp://transfer` 事件与列表命令共用）。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct TransferState {
    #[ts(type = "number")]
    pub id: u64,
    #[ts(type = "number")]
    pub sftp_id: u64,
    /// `download` 或 `upload`
    pub kind: String,
    pub remote_path: String,
    pub local_path: String,
    /// `queued` | `running` | `completed` | `failed` | `cancelled`
    pub state: String,
    #[ts(type = "number")]
    pub bytes_done: u64,
    #[ts(type = "number | null")]
    pub total_bytes: Option<u64>,
    pub error: Option<String>,
    /// 中断分片仍有效，可从 `resume_offset_bytes` 继续。
    pub resumable: bool,
    #[ts(type = "number")]
    pub resume_offset_bytes: u64,
}

/// 本地目录条目（双栏的本地侧）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct LocalEntry {
    pub name: String,
    pub kind: SftpEntryKind,
    #[ts(type = "number | null")]
    pub size: Option<u64>,
}

/// 远程编辑打开结果。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct EditOpened {
    #[ts(type = "number")]
    pub edit_id: u64,
    pub local_path: String,
    pub remote_path: String,
}

/// 远程编辑回传结果：`conflict` = 远端已被改动且未强制覆盖（本地内容未回传）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct EditSaveResult {
    pub saved: bool,
    pub conflict: bool,
}

#[cfg(test)]
mod tests {
    use super::{AppInfo, SftpEntryKind};

    #[test]
    fn app_info_matches_crate_metadata() {
        let info = AppInfo::current();
        assert_eq!(info.name, "vigilx");
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert!(!info.platform.is_empty());
    }

    #[test]
    fn sftp_entry_kind_uses_pascal_case_wire_contract() {
        assert_eq!(
            serde_json::to_string(&SftpEntryKind::Dir).unwrap(),
            r#""Dir""#
        );
        assert_eq!(
            serde_json::to_string(&SftpEntryKind::File).unwrap(),
            r#""File""#
        );
        assert_eq!(
            serde_json::to_string(&SftpEntryKind::Symlink).unwrap(),
            r#""Symlink""#
        );
        assert_eq!(
            serde_json::to_string(&SftpEntryKind::Other).unwrap(),
            r#""Other""#
        );
    }
}
