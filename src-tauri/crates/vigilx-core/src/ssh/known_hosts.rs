//! SSH 主机密钥 TOFU 存储（首次信任、变更告警）。
//! M0 采用仓库外 JSON 文件（app 数据目录），由调用方传入路径；格式不进 IPC。
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{VigilxError, CODE_SSH_HOST_KEY_CHANGED};

#[derive(Debug, Default, Serialize, Deserialize)]
struct KnownHostsFile {
    version: u32,
    entries: BTreeMap<String, String>,
}

#[derive(Debug)]
pub struct KnownHosts {
    path: PathBuf,
    entries: BTreeMap<String, String>,
}

impl KnownHosts {
    pub fn load(path: &Path) -> Result<Self, VigilxError> {
        if !path.exists() {
            return Ok(Self {
                path: path.to_path_buf(),
                entries: BTreeMap::new(),
            });
        }
        let raw = std::fs::read_to_string(path)
            .map_err(|error| VigilxError::Io(format!("known_hosts 读取失败：{error}")))?;
        let file: KnownHostsFile = serde_json::from_str(&raw)
            .map_err(|error| VigilxError::Parse(format!("known_hosts 解析失败：{error}")))?;
        Ok(Self {
            path: path.to_path_buf(),
            entries: file.entries,
        })
    }

    /// 启动期加载：损坏文件隔离成 `*.corrupt-<纳秒>` 后空启动。
    /// 红线：读取 / 解析失败 = unknown，绝不能当作空，也不能让 App 直接退出。
    pub fn load_or_recover(path: &Path) -> (Self, Option<PathBuf>) {
        match Self::load(path) {
            Ok(hosts) => (hosts, None),
            Err(_) => {
                let stamp = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|value| value.as_nanos())
                    .unwrap_or_default();
                let backup = path.with_extension(format!("json.corrupt-{stamp}"));
                let quarantined = std::fs::rename(path, &backup).ok().map(|_| backup);
                (
                    Self {
                        path: path.to_path_buf(),
                        entries: BTreeMap::new(),
                    },
                    quarantined,
                )
            }
        }
    }

    pub fn save(&self) -> Result<(), VigilxError> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| VigilxError::Io(format!("known_hosts 目录创建失败：{error}")))?;
        }
        let file = KnownHostsFile {
            version: 1,
            entries: self.entries.clone(),
        };
        let raw = serde_json::to_string_pretty(&file)
            .map_err(|error| VigilxError::Internal(format!("known_hosts 序列化失败：{error}")))?;
        let temp = self.path.with_extension("json.tmp");
        std::fs::write(&temp, raw)
            .map_err(|error| VigilxError::Io(format!("known_hosts 写入失败：{error}")))?;
        if std::fs::rename(&temp, &self.path).is_err() {
            let _ = std::fs::remove_file(&temp);
            return Err(VigilxError::Io(
                "known_hosts 写入失败：替换目标文件失败".into(),
            ));
        }
        Ok(())
    }

    /// 首次连接 → 信任并持久化；密钥一致 → 通过；不一致 → 拒绝（疑似中间人）。
    pub fn verify_or_trust(
        &mut self,
        host: &str,
        port: u16,
        key_base64: &str,
    ) -> Result<(), VigilxError> {
        let id = format!("{host}:{port}");
        match self.entries.get(&id) {
            Some(stored) if stored == key_base64 => Ok(()),
            Some(stored) => Err(VigilxError::coded(
                CODE_SSH_HOST_KEY_CHANGED,
                format!("expected {stored}, got {key_base64} (host {host}:{port})"),
            )),
            None => {
                self.entries.insert(id, key_base64.to_string());
                self.save()
            }
        }
    }

    pub fn entries(&self) -> &BTreeMap<String, String> {
        &self.entries
    }

    /// 插入或替换某主机的已信任密钥（供"忘记主机密钥"与测试使用）。
    pub fn replace(&mut self, host: &str, port: u16, key_base64: &str) -> Result<(), VigilxError> {
        self.entries
            .insert(format!("{host}:{port}"), key_base64.to_string());
        self.save()
    }
}

#[cfg(test)]
mod tests {
    use super::KnownHosts;
    use crate::error::VigilxError;
    use std::path::{Path, PathBuf};

    fn host_file(dir: &Path) -> PathBuf {
        dir.join("known_hosts.json")
    }

    #[test]
    fn first_connect_trusts_and_persists() {
        let dir = tempfile::tempdir().expect("临时目录");
        let mut hosts = KnownHosts::load(&host_file(dir.path())).expect("加载空 known_hosts");
        hosts
            .verify_or_trust("localhost", 2222, "AAAA")
            .expect("首次连接必须信任");
        assert_eq!(
            hosts.entries().get("localhost:2222").map(String::as_str),
            Some("AAAA")
        );
        let reloaded = KnownHosts::load(&host_file(dir.path())).expect("重新加载");
        assert_eq!(reloaded.entries().len(), 1);
    }

    #[test]
    fn key_mismatch_is_rejected_as_host_key_change() {
        let dir = tempfile::tempdir().expect("临时目录");
        let mut hosts = KnownHosts::load(&host_file(dir.path())).expect("加载空 known_hosts");
        hosts.verify_or_trust("h", 22, "OLD").expect("首次信任");
        let error = hosts
            .verify_or_trust("h", 22, "NEW")
            .expect_err("密钥变更必须拒绝");
        assert!(matches!(error, VigilxError::Coded { .. }));
    }

    #[test]
    fn load_or_recover_quarantines_a_corrupt_file_and_starts_empty() {
        let dir = tempfile::tempdir().expect("临时目录");
        let path = host_file(dir.path());
        std::fs::write(&path, "{ not json").expect("写入损坏文件");

        let (hosts, quarantined) = KnownHosts::load_or_recover(&path);

        assert!(hosts.entries().is_empty());
        assert!(!path.exists(), "损坏文件必须被挪开，不能被静默覆盖");
        let quarantined = quarantined.expect("必须报告隔离路径");
        assert!(quarantined.starts_with(dir.path()));
        assert_eq!(
            std::fs::read_to_string(&quarantined).expect("隔离文件可读"),
            "{ not json"
        );
    }

    #[test]
    fn load_or_recover_keeps_a_valid_file() {
        let dir = tempfile::tempdir().expect("临时目录");
        let path = host_file(dir.path());
        let mut hosts = KnownHosts::load(&path).expect("加载空 known_hosts");
        hosts.verify_or_trust("h", 22, "KEY").expect("首次信任");

        let (reloaded, quarantined) = KnownHosts::load_or_recover(&path);

        assert!(quarantined.is_none());
        assert_eq!(reloaded.entries().len(), 1);
    }

    #[test]
    fn save_replaces_atomically_and_leaves_no_temp_file() {
        let dir = tempfile::tempdir().expect("临时目录");
        let path = host_file(dir.path());
        let mut hosts = KnownHosts::load(&path).expect("加载空 known_hosts");
        hosts.verify_or_trust("h", 22, "ONE").expect("第一次写入");
        hosts.replace("h", 22, "TWO").expect("第二次写入");

        assert_eq!(
            KnownHosts::load(&path)
                .expect("重新加载")
                .entries()
                .get("h:22")
                .map(String::as_str),
            Some("TWO")
        );
        let mut names: Vec<String> = std::fs::read_dir(dir.path())
            .expect("列目录")
            .map(|entry| {
                entry
                    .expect("目录项")
                    .file_name()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        names.sort();
        assert_eq!(names, vec!["known_hosts.json".to_string()]);
    }
}
