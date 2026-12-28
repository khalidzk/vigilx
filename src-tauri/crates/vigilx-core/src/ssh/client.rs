use std::sync::Arc;

use russh::client;
use russh::keys::PublicKeyOrCertificate;
use tokio::sync::Mutex;

use crate::error::{VigilxError, CODE_SSH_HOST_KEY_CHANGED};
use crate::ssh::known_hosts::KnownHosts;

/// 客户端事件回调只关心一个结果：主机密钥是否可信。
#[derive(Debug, Clone)]
pub enum HostKeyVerdict {
    Trusted,
    Changed { expected: String, actual: String },
}

#[derive(Clone)]
pub struct Client {
    pub host: String,
    pub port: u16,
    pub known_hosts: Arc<Mutex<KnownHosts>>,
    pub verdict: Arc<Mutex<Option<HostKeyVerdict>>>,
    pub host_key: Arc<Mutex<Option<String>>>,
}

impl client::Handler for Client {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(cert) => {
                russh::keys::PublicKey::new(cert.public_key().clone(), cert.comment().to_string())
            }
        };
        let key_base64 = key.to_openssh().map_err(|_| russh::Error::Disconnect)?;
        let mut hosts = self.known_hosts.lock().await;
        match hosts.verify_or_trust(&self.host, self.port, &key_base64) {
            Ok(()) => {
                *self.host_key.lock().await = Some(key_base64);
                *self.verdict.lock().await = Some(HostKeyVerdict::Trusted);
                Ok(true)
            }
            Err(VigilxError::Coded { code, message }) if code == CODE_SSH_HOST_KEY_CHANGED => {
                *self.verdict.lock().await = Some(HostKeyVerdict::Changed {
                    expected: message
                        .strip_prefix("expected ")
                        .and_then(|value| value.split(", got ").next())
                        .unwrap_or(&message)
                        .to_string(),
                    actual: key_base64,
                });
                Ok(false)
            }
            Err(_) => Err(russh::Error::Disconnect),
        }
    }
}

pub fn host_key_changed_error(verdict: &HostKeyVerdict) -> VigilxError {
    match verdict {
        HostKeyVerdict::Trusted => {
            VigilxError::coded(CODE_SSH_HOST_KEY_CHANGED, "no change recorded")
        }
        HostKeyVerdict::Changed { expected, actual } => VigilxError::coded(
            CODE_SSH_HOST_KEY_CHANGED,
            format!("stored {expected}, server presented {actual}"),
        ),
    }
}
