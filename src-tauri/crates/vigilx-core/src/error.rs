use serde::Serialize;
use thiserror::Error;

/// VigilX 统一错误类型。
///
/// Rust 不承担 UI 文案：IPC 序列化为 `{ code, message, params }`，前端按稳定 `code`
/// 本地化（i18n 键 = `error.<code>`），`message` 是英文技术说明，仅供日志排障。
#[derive(Debug, Error)]
pub enum VigilxError {
    #[error("config error: {0}")]
    Config(String),
    #[error("parse error: {0}")]
    Parse(String),
    #[error("ssh error: {0}")]
    Ssh(String),
    #[error("io error: {0}")]
    Io(String),
    #[error("internal error: {0}")]
    Internal(String),
    /// 带稳定错误码的细分错误；前端文案键 = `error.<code>`。
    #[error("{message}")]
    Coded { code: &'static str, message: String },
}

pub const CODE_CONFIG: &str = "config.invalid";
pub const CODE_PARSE: &str = "parse.failed";
pub const CODE_SSH: &str = "ssh.failed";
pub const CODE_IO: &str = "io.failed";
pub const CODE_INTERNAL: &str = "internal.failed";

pub const CODE_UPDATER_CONFIG_MISSING: &str = "updater.config_missing";
pub const CODE_UPDATER_PUBKEY_MISSING: &str = "updater.pubkey_missing";
pub const CODE_UPDATER_CHANNEL_UNKNOWN: &str = "updater.channel_unknown";
pub const CODE_UPDATER_ENDPOINT_INVALID: &str = "updater.endpoint_invalid";
pub const CODE_UPDATER_CHECK_FAILED: &str = "updater.check_failed";
pub const CODE_UPDATER_INSTALL_FAILED: &str = "updater.install_failed";
pub const CODE_UPDATER_NO_UPDATE: &str = "updater.no_update";

pub const CODE_SSH_CONNECT_FAILED: &str = "ssh.connect_failed";
pub const CODE_SSH_AUTH_FAILED: &str = "ssh.auth_failed";
pub const CODE_SSH_HOST_KEY_CHANGED: &str = "ssh.host_key_changed";
pub const CODE_SSH_TIMEOUT: &str = "ssh.timeout";
pub const CODE_SSH_CHANNEL_FAILED: &str = "ssh.channel_failed";
pub const CODE_SSH_KEY_LOAD_FAILED: &str = "ssh.key_load_failed";
pub const CODE_SSH_SESSION_NOT_FOUND: &str = "ssh.session_not_found";
pub const CODE_SSH_CONFIG_INVALID: &str = "ssh.config_invalid";
pub const CODE_SFTP_NOT_CONNECTED: &str = "sftp.not_connected";
pub const CODE_SFTP_OPERATION_FAILED: &str = "sftp.operation_failed";
pub const CODE_SFTP_CANCELLED: &str = "sftp.cancelled";
pub const CODE_CREDENTIAL_STORE_FAILED: &str = "credential.store_failed";
pub const CODE_CREDENTIAL_NOT_FOUND: &str = "credential.not_found";

pub const CODE_AI_CONFIG_INVALID: &str = "ai.config_invalid";
pub const CODE_AI_PROVIDER_UNREACHABLE: &str = "ai.provider_unreachable";
pub const CODE_AI_AUTH_FAILED: &str = "ai.auth_failed";
pub const CODE_AI_TIMEOUT: &str = "ai.timeout";
pub const CODE_AI_TOOL_UNKNOWN: &str = "ai.tool_unknown";
pub const CODE_AI_TOOL_ARGS_INVALID: &str = "ai.tool_args_invalid";
pub const CODE_AI_APPROVAL_REQUIRED: &str = "ai.approval_required";
pub const CODE_AI_APPROVAL_DENIED: &str = "ai.approval_denied";
pub const CODE_AI_APPROVAL_INVALID: &str = "ai.approval_invalid";
pub const CODE_AI_TOOL_UI_SIDE: &str = "ai.tool_ui_side";

impl VigilxError {
    /// 稳定错误码；前端 i18n 键 = `error.<code>`。
    pub fn code(&self) -> &'static str {
        match self {
            Self::Config(_) => CODE_CONFIG,
            Self::Parse(_) => CODE_PARSE,
            Self::Ssh(_) => CODE_SSH,
            Self::Io(_) => CODE_IO,
            Self::Internal(_) => CODE_INTERNAL,
            Self::Coded { code, .. } => code,
        }
    }

    /// 错误参数（如缺失的核心字段名、失败地址），供前端插值。
    pub fn params(&self) -> serde_json::Value {
        let detail = match self {
            Self::Config(detail)
            | Self::Parse(detail)
            | Self::Ssh(detail)
            | Self::Io(detail)
            | Self::Internal(detail)
            | Self::Coded {
                message: detail, ..
            } => detail.clone(),
        };
        serde_json::json!({ "detail": detail })
    }

    /// 细分错误码便捷构造。
    pub fn coded(code: &'static str, message: impl Into<String>) -> Self {
        Self::Coded {
            code,
            message: message.into(),
        }
    }
}

impl Serialize for VigilxError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeMap;
        let mut map = serializer.serialize_map(Some(3))?;
        map.serialize_entry("code", self.code())?;
        map.serialize_entry("message", &self.to_string())?;
        map.serialize_entry("params", &self.params())?;
        map.end()
    }
}

impl From<std::io::Error> for VigilxError {
    fn from(error: std::io::Error) -> Self {
        Self::Io(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{VigilxError, CODE_UPDATER_PUBKEY_MISSING};

    #[test]
    fn error_display_is_technical_english_for_logs() {
        let error = VigilxError::Parse("missing core fields: uptime".to_string());
        assert_eq!(
            error.to_string(),
            "parse error: missing core fields: uptime"
        );
    }

    #[test]
    fn error_serializes_as_code_message_params_for_ipc() {
        let error = VigilxError::Io("disk read failed".to_string());
        let json = serde_json::to_value(&error).expect("序列化必须成功");
        assert_eq!(json["code"], "io.failed");
        assert_eq!(json["message"], "io error: disk read failed");
        assert_eq!(json["params"]["detail"], "disk read failed");
    }

    #[test]
    fn io_error_converts_into_typed_error() {
        let io_error = std::io::Error::new(std::io::ErrorKind::NotFound, "no such file");
        let error: VigilxError = io_error.into();
        assert!(matches!(error, VigilxError::Io(_)));
    }

    #[test]
    fn coded_errors_carry_stable_frontend_keys() {
        let error = VigilxError::coded(
            CODE_UPDATER_PUBKEY_MISSING,
            "updater pubkey is not configured",
        );
        assert_eq!(error.code(), "updater.pubkey_missing");
        let json = serde_json::to_value(&error).expect("序列化必须成功");
        assert_eq!(json["code"], "updater.pubkey_missing");
        assert_eq!(json["params"]["detail"], "updater pubkey is not configured");
    }
}
