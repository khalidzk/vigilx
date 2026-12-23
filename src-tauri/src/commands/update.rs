use serde_json::json;
use tauri::{AppHandle, Emitter};

use crate::error::{
    VigilxError, CODE_UPDATER_CHECK_FAILED, CODE_UPDATER_CONFIG_MISSING,
    CODE_UPDATER_ENDPOINT_INVALID, CODE_UPDATER_INSTALL_FAILED, CODE_UPDATER_NO_UPDATE,
    CODE_UPDATER_PUBKEY_MISSING,
};
use crate::updater::{UpdateChannel, UpdateInfo};

fn updater_config_pubkey(app: &AppHandle) -> Result<String, VigilxError> {
    let config = app.config().plugins.0.get("updater").ok_or_else(|| {
        VigilxError::coded(
            CODE_UPDATER_CONFIG_MISSING,
            "missing plugins.updater config",
        )
    })?;
    let pubkey = config
        .get("pubkey")
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if pubkey.is_empty() {
        return Err(VigilxError::coded(
            CODE_UPDATER_PUBKEY_MISSING,
            "updater pubkey is not configured (plugins.updater.pubkey is empty)",
        ));
    }
    Ok(pubkey)
}

fn parse_channel(raw: &str) -> Result<UpdateChannel, VigilxError> {
    UpdateChannel::parse(raw).ok_or_else(|| VigilxError::Config(format!("未知更新通道：{raw}")))
}

/// 检查指定通道是否有新版本；更新包签名由 tauri-plugin-updater 按 pubkey 强制校验。
#[tauri::command]
pub async fn check_for_updates(app: AppHandle, channel: String) -> Result<UpdateInfo, VigilxError> {
    let channel = parse_channel(&channel)?;
    updater_config_pubkey(&app)?;
    use tauri_plugin_updater::UpdaterExt;
    let endpoint = channel.endpoint().parse().map_err(|error| {
        VigilxError::coded(
            CODE_UPDATER_ENDPOINT_INVALID,
            format!("invalid update endpoint: {error}"),
        )
    })?;
    let update = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| VigilxError::Internal(error.to_string()))?
        .build()
        .map_err(|error| VigilxError::Internal(error.to_string()))?
        .check()
        .await
        .map_err(|error| {
            VigilxError::coded(
                CODE_UPDATER_CHECK_FAILED,
                format!("update check failed: {error}"),
            )
        })?;
    let current_version = app.package_info().version.to_string();
    Ok(match update {
        Some(update) => UpdateInfo {
            channel: format!("{channel:?}").to_ascii_lowercase(),
            current_version,
            available: true,
            version: update.version.clone(),
            notes: update.body.clone().unwrap_or_default(),
        },
        None => UpdateInfo {
            channel: format!("{channel:?}").to_ascii_lowercase(),
            current_version,
            available: false,
            version: String::new(),
            notes: String::new(),
        },
    })
}

/// 下载并安装更新（进度事件 `updater://progress`），完成后重启应用。
#[tauri::command]
pub async fn install_update(app: AppHandle, channel: String) -> Result<(), VigilxError> {
    let channel = parse_channel(&channel)?;
    updater_config_pubkey(&app)?;
    use tauri_plugin_updater::UpdaterExt;
    let endpoint = channel.endpoint().parse().map_err(|error| {
        VigilxError::coded(
            CODE_UPDATER_ENDPOINT_INVALID,
            format!("invalid update endpoint: {error}"),
        )
    })?;
    let update = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| VigilxError::Internal(error.to_string()))?
        .build()
        .map_err(|error| VigilxError::Internal(error.to_string()))?
        .check()
        .await
        .map_err(|error| {
            VigilxError::coded(
                CODE_UPDATER_CHECK_FAILED,
                format!("update check failed: {error}"),
            )
        })?
        .ok_or_else(|| {
            VigilxError::coded(
                CODE_UPDATER_NO_UPDATE,
                "already up to date, nothing to install",
            )
        })?;
    let app_for_progress = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                let _ = app_for_progress.emit(
                    "updater://progress",
                    json!({ "chunk": chunk, "total": total }),
                );
            },
            || {
                let _ = app.emit("updater://download-finished", json!({}));
            },
        )
        .await
        .map_err(|error| {
            VigilxError::coded(
                CODE_UPDATER_INSTALL_FAILED,
                format!("update install failed: {error}"),
            )
        })?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::parse_channel;
    use crate::error::VigilxError;

    #[test]
    fn unknown_channel_is_a_config_error() {
        let error = parse_channel("beta").expect_err("未知通道必须报错");
        assert!(matches!(error, VigilxError::Config(_)));
    }
}
