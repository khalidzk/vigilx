pub mod ai;
pub mod audit;
pub mod commands;
pub mod credentials;
pub mod diagnostics;
pub mod ipc;
pub mod sessions;
pub mod ssh_sessions;
pub mod state;
pub mod storage;
pub mod updater;

pub use vigilx_core::error;
pub use vigilx_core::monitor;

use std::sync::Arc;

use tauri::Manager;
use tokio::sync::Mutex;

use vigilx_core::ssh::known_hosts::KnownHosts;

use crate::credentials::{CredentialState, KeyringCredentialStore};
use crate::monitor::ring_buffer::DEFAULT_CAPACITY;
use crate::state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(storage::DATABASE_URL, storage::migrations())
                .build(),
        )
        .setup(|app| {
            crate::credentials::init_default_store()?;
            let known_hosts_dir = app.path().app_local_data_dir()?.join("ssh");
            let known_hosts_path = known_hosts_dir.join("known_hosts.json");
            let registry = sessions::SessionRegistry::new(Arc::new(Mutex::new(KnownHosts::load(
                &known_hosts_path,
            )?)));
            app.manage(AppState::new(DEFAULT_CAPACITY)?);
            app.manage(commands::facts::FactsCache::default());
            app.manage(ai::approval::ApprovalGate::default());
            app.manage(CredentialState::new(Arc::new(KeyringCredentialStore)));
            let diagnostics_dir = app.path().app_local_data_dir()?.join("diagnostics");
            app.manage(Arc::new(diagnostics::Diagnostics::open(&diagnostics_dir)?));
            let audit_path = app.path().app_local_data_dir()?.join("audit");
            let audit = Arc::new(audit::AuditLogger::open(&audit_path.join("audit.jsonl"))?);
            app.manage(ssh_sessions::SshSessions {
                registry: Arc::new(registry),
                known_hosts_path,
                audit,
            });
            Ok(())
        });

    let builder = attach_wdio_plugins(builder);

    if let Err(error) = builder
        .invoke_handler(tauri::generate_handler![
            commands::system::app_info,
            commands::system::data_dir,
            commands::diagnostics::diagnostics_set_enabled,
            commands::diagnostics::diagnostics_status,
            commands::diagnostics::diagnostics_clear,
            commands::monitor::get_monitor_snapshot,
            commands::collect::collect_monitor,
            commands::update::check_for_updates,
            commands::update::install_update,
            commands::ssh::connect_ssh,
            commands::ssh::exec_ssh,
            commands::ssh::open_pty,
            commands::ssh::write_pty,
            commands::ssh::resize_pty,
            commands::ssh::close_pty,
            commands::ssh::close_session,
            commands::sftp::sftp_open,
            commands::sftp::sftp_close,
            commands::sftp::sftp_read_dir,
            commands::sftp::sftp_home,
            commands::sftp::sftp_mkdir,
            commands::sftp::sftp_rename,
            commands::sftp::sftp_remove_file,
            commands::sftp::sftp_remove_dir,
            commands::sftp::sftp_enqueue_download,
            commands::sftp::sftp_enqueue_upload,
            commands::sftp::sftp_cancel_transfer,
            commands::sftp::sftp_resume_transfer,
            commands::sftp::sftp_transfer_list,
            commands::sftp::audit_export,
            commands::sftp::sftp_edit_open,
            commands::sftp::sftp_edit_save,
            commands::sftp::sftp_edit_discard,
            commands::sftp::sftp_upload_dir,
            commands::sftp::sftp_exists,
            commands::sftp::local_path_is_dir,
            commands::audit::audit_record_command,
            commands::ai::ai_test_connection,
            commands::ai::ai_chat_stream,
            commands::ai::ai_tool_specs,
            commands::ai::ai_tool_execute,
            commands::ai::ai_approval_begin,
            commands::ai::ai_approval_begin_plan,
            commands::ai::ai_approval_resolve,
            commands::facts::collect_host_facts,
            commands::facts::get_host_facts,
            commands::ssh_config::import_ssh_config,
            commands::credentials::credential_set,
            commands::credentials::credential_get,
            commands::credentials::credential_delete,
        ])
        .run(tauri::generate_context!())
    {
        eprintln!("VigilX 启动失败：{error}");
        std::process::exit(1);
    }
}

/// 原生 E2E / 性能探针专用：只在 `--features wdio` 下挂 WDIO 插件。
/// 发布流水线（release.yml / build-release）从不传该 feature，所以正式产物不携带；
/// `pnpm perf:build` 会产出 release + wdio 的二进制，供 `pnpm perf:echo` / `perf:memory` 测 release profile。
#[cfg(feature = "wdio")]
fn attach_wdio_plugins(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init())
}

#[cfg(not(feature = "wdio"))]
fn attach_wdio_plugins(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
}
