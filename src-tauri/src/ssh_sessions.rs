//! App 层的 SSH 会话注册表与 known_hosts 文件位置。
use std::path::PathBuf;
use std::sync::Arc;

use tokio::sync::Mutex;
use vigilx_core::ssh::known_hosts::KnownHosts;

use crate::sessions::SessionRegistry;

pub struct SshSessions {
    pub registry: Arc<SessionRegistry>,
    pub known_hosts_path: PathBuf,
    pub audit: Arc<crate::audit::AuditLogger>,
}

impl SshSessions {
    pub fn known_hosts(&self) -> Arc<Mutex<KnownHosts>> {
        self.registry.known_hosts.clone()
    }

    pub fn known_hosts_path(&self) -> PathBuf {
        self.known_hosts_path.clone()
    }
}
