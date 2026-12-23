use serde::Serialize;
use ts_rs::TS;

/// 更新通道；端点指向 `channels` 分支的通道文件（ADR-0003 §2.5）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateChannel {
    Daily,
    Stable,
}

impl UpdateChannel {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "daily" | "edge" => Some(Self::Daily),
            "stable" => Some(Self::Stable),
            _ => None,
        }
    }

    pub fn endpoint(&self) -> &'static str {
        match self {
            Self::Daily => "https://raw.githubusercontent.com/khalidzk/vigilx/channels/daily.json",
            Self::Stable => {
                "https://raw.githubusercontent.com/khalidzk/vigilx/channels/stable.json"
            }
        }
    }
}

/// 更新检查结果；`available = false` 时其余字段为空。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct UpdateInfo {
    pub channel: String,
    pub current_version: String,
    pub available: bool,
    pub version: String,
    pub notes: String,
}

#[cfg(test)]
mod tests {
    use super::{UpdateChannel, UpdateInfo};

    #[test]
    fn channel_parse_accepts_aliases_and_rejects_unknown() {
        assert_eq!(UpdateChannel::parse("daily"), Some(UpdateChannel::Daily));
        assert_eq!(UpdateChannel::parse("Edge "), Some(UpdateChannel::Daily));
        assert_eq!(UpdateChannel::parse("stable"), Some(UpdateChannel::Stable));
        assert_eq!(UpdateChannel::parse("nightly"), None);
    }

    #[test]
    fn endpoints_point_to_channels_branch() {
        assert_eq!(
            UpdateChannel::Daily.endpoint(),
            "https://raw.githubusercontent.com/khalidzk/vigilx/channels/daily.json"
        );
        assert!(UpdateChannel::Stable
            .endpoint()
            .ends_with("/channels/stable.json"));
    }

    #[test]
    fn update_info_serializes_camel_case_for_ts_bindings() {
        let info = UpdateInfo {
            channel: "daily".to_string(),
            current_version: "0.1.0".to_string(),
            available: true,
            version: "0.1.12".to_string(),
            notes: "release notes".to_string(),
        };
        let json = serde_json::to_value(&info).expect("序列化必须成功");
        assert_eq!(json["currentVersion"], "0.1.0");
        assert!(json["available"].as_bool().unwrap());
    }
}
