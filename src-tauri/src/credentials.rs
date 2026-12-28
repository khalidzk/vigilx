use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use keyring_core::Entry;
use vigilx_core::error::{VigilxError, CODE_CREDENTIAL_STORE_FAILED};

/// keyring service 名（凭据 id 挂在该服务下，永不写入 SQLite / 日志）。
pub const KEYRING_SERVICE: &str = "com.khalidzk.vigilx";

/// 凭据存储抽象：keyring 生产实现 + 测试内存实现。
pub trait CredentialStore: Send + Sync {
    fn set(&self, key: &str, secret: &str) -> Result<(), VigilxError>;
    fn get(&self, key: &str) -> Result<Option<String>, VigilxError>;
    fn delete(&self, key: &str) -> Result<(), VigilxError>;
}

#[derive(Default)]
pub struct KeyringCredentialStore;

fn store_error(error: keyring_core::Error) -> VigilxError {
    VigilxError::coded(CODE_CREDENTIAL_STORE_FAILED, error.to_string())
}

impl CredentialStore for KeyringCredentialStore {
    fn set(&self, key: &str, secret: &str) -> Result<(), VigilxError> {
        let entry = Entry::new(KEYRING_SERVICE, key).map_err(store_error)?;
        entry.set_password(secret).map_err(store_error)
    }

    fn get(&self, key: &str) -> Result<Option<String>, VigilxError> {
        let entry = Entry::new(KEYRING_SERVICE, key).map_err(store_error)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(error) => Err(store_error(error)),
        }
    }

    fn delete(&self, key: &str) -> Result<(), VigilxError> {
        let entry = Entry::new(KEYRING_SERVICE, key).map_err(store_error)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(error) => Err(store_error(error)),
        }
    }
}

/// 按平台初始化默认凭据存储（必须在任何 Entry 创建前调用一次）。
pub fn init_default_store() -> Result<(), VigilxError> {
    #[cfg(windows)]
    {
        let store = windows_native_keyring_store::Store::new().map_err(store_error)?;
        keyring_core::set_default_store(store);
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        let store = linux_keyutils_keyring_store::Store::new().map_err(store_error)?;
        keyring_core::set_default_store(store);
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        let store = apple_native_keyring_store::Store::new().map_err(store_error)?;
        keyring_core::set_default_store(store);
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        Ok(())
    }
}

/// 测试专用内存实现；生产代码不得引用。
#[derive(Default)]
pub struct InMemoryCredentialStore {
    secrets: Mutex<HashMap<String, String>>,
}

impl CredentialStore for InMemoryCredentialStore {
    fn set(&self, key: &str, secret: &str) -> Result<(), VigilxError> {
        self.secrets
            .lock()
            .map_err(|error| VigilxError::Internal(error.to_string()))?
            .insert(key.to_string(), secret.to_string());
        Ok(())
    }

    fn get(&self, key: &str) -> Result<Option<String>, VigilxError> {
        Ok(self
            .secrets
            .lock()
            .map_err(|error| VigilxError::Internal(error.to_string()))?
            .get(key)
            .cloned())
    }

    fn delete(&self, key: &str) -> Result<(), VigilxError> {
        self.secrets
            .lock()
            .map_err(|error| VigilxError::Internal(error.to_string()))?
            .remove(key);
        Ok(())
    }
}

/// Tauri 管理的凭据存储句柄。
#[derive(Clone)]
pub struct CredentialState {
    store: Arc<dyn CredentialStore>,
}

impl CredentialState {
    pub fn new(store: Arc<dyn CredentialStore>) -> Self {
        Self { store }
    }

    pub fn store(&self) -> Arc<dyn CredentialStore> {
        self.store.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::{CredentialStore, InMemoryCredentialStore};

    #[test]
    fn in_memory_store_round_trips_and_deletes() {
        let store = InMemoryCredentialStore::default();
        store.set("cred-1", "dev-only-placeholder").unwrap();
        assert_eq!(
            store.get("cred-1").unwrap(),
            Some("dev-only-placeholder".to_string())
        );
        store.delete("cred-1").unwrap();
        assert_eq!(store.get("cred-1").unwrap(), None);
    }
}
