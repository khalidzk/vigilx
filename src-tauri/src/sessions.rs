//! SSH 会话与 PTY 注册表（app 层）。核心连接逻辑在 `vigilx_core::ssh`。
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

use tokio::io::{AsyncWrite, AsyncWriteExt};
use tokio::sync::{mpsc, Mutex, Semaphore};
use vigilx_core::error::CODE_SFTP_OPERATION_FAILED;
use vigilx_core::error::{VigilxError, CODE_SFTP_NOT_CONNECTED, CODE_SSH_SESSION_NOT_FOUND};
use vigilx_core::ssh::known_hosts::KnownHosts;
use vigilx_core::ssh::session::SshSession;
use vigilx_core::ssh::sftp::SftpClient;

use crate::ipc::models::TransferState;

pub type BoxedPtyWriter = Box<dyn AsyncWrite + Unpin + Send>;

/// 一个 PTY 的可写端 + 控制句柄；读端由后台任务独占。
pub struct PtyHandle {
    pub writer: Arc<Mutex<BoxedPtyWriter>>,
    pub resize_tx: mpsc::UnboundedSender<(u32, u32)>,
    pub close_tx: mpsc::UnboundedSender<()>,
    pub closed: Arc<AtomicBool>,
    pub session_id: String,
}

/// 一次文件传输的记录：共享实时状态 + 取消标记。
#[derive(Clone)]
pub struct TransferRecord {
    pub sftp_id: u64,
    pub session_id: String,
    pub cancel: Arc<AtomicBool>,
    pub state: Arc<StdMutex<TransferState>>,
}

/// 一次远程编辑会话：拉取时的指纹用于回传前冲突检测。
#[derive(Clone)]
pub struct EditSession {
    pub sftp_id: u64,
    pub session_id: String,
    pub remote_path: String,
    pub local_path: std::path::PathBuf,
    pub original_hash: std::sync::Arc<StdMutex<String>>,
}
/// 一个已打开的 SFTP 会话（一个 SSH 会话可有多个）。
pub struct SftpHandle {
    pub client: Arc<SftpClient>,
    pub session_id: String,
}

pub struct SessionRegistry {
    sessions: Mutex<HashMap<String, Arc<Mutex<SshSession>>>>,
    ptys: Mutex<HashMap<u64, Arc<PtyHandle>>>,
    transfers: Mutex<HashMap<u64, Arc<TransferRecord>>>,
    edits: Mutex<HashMap<u64, Arc<EditSession>>>,
    sftps: Mutex<HashMap<u64, Arc<SftpHandle>>>,
    pub known_hosts: Arc<Mutex<KnownHosts>>,
    session_counter: AtomicU64,
    pty_counter: AtomicU64,
    transfer_counter: AtomicU64,
    transfer_gate: Arc<Semaphore>,
    sftp_counter: AtomicU64,
    edit_counter: AtomicU64,
}

pub struct ResumeClaim {
    pub sftp_id: u64,
    pub session_id: String,
    pub kind: String,
    pub remote_path: String,
    pub local_path: String,
    pub total_bytes: Option<u64>,
    pub resume_offset_bytes: u64,
    pub state: TransferState,
    pub rollback_state: TransferState,
}

impl SessionRegistry {
    pub fn new(known_hosts: Arc<Mutex<KnownHosts>>) -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            ptys: Mutex::new(HashMap::new()),
            transfers: Mutex::new(HashMap::new()),
            edits: Mutex::new(HashMap::new()),
            sftps: Mutex::new(HashMap::new()),
            known_hosts,
            session_counter: AtomicU64::new(1),
            pty_counter: AtomicU64::new(1),
            transfer_counter: AtomicU64::new(1),
            transfer_gate: Arc::new(Semaphore::new(3)),
            sftp_counter: AtomicU64::new(1),
            edit_counter: AtomicU64::new(1),
        }
    }

    pub fn new_session_id(&self) -> String {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or_default();
        let counter = self.session_counter.fetch_add(1, Ordering::Relaxed);
        format!("s-{nanos:x}-{counter:x}")
    }

    pub async fn insert_session(&self, id: String, session: SshSession) -> Arc<Mutex<SshSession>> {
        let shared = Arc::new(Mutex::new(session));
        self.sessions.lock().await.insert(id, shared.clone());
        shared
    }

    pub async fn session(&self, id: &str) -> Result<Arc<Mutex<SshSession>>, VigilxError> {
        self.sessions
            .lock()
            .await
            .get(id)
            .cloned()
            .ok_or_else(|| VigilxError::coded(CODE_SSH_SESSION_NOT_FOUND, id))
    }

    /// 关闭并移除会话；返回是否存在。
    pub async fn remove_session(&self, id: &str) -> bool {
        let removed_session = self.sessions.lock().await.remove(id);
        let removed = removed_session.is_some();
        if removed {
            self.close_session_ptys(id).await;
            self.close_session_sftps(id).await;
            removed_session
                .expect("已判定存在")
                .lock()
                .await
                .disconnect()
                .await;
        }
        removed
    }

    /// 关闭某会话的全部 PTY（发关闭信号并移出注册表）；返回关闭数量。
    pub async fn close_session_ptys(&self, id: &str) -> usize {
        let pty_ids: Vec<u64> = {
            let ptys = self.ptys.lock().await;
            ptys.iter()
                .filter(|(_, pty)| pty.session_id == id)
                .map(|(pty_id, _)| *pty_id)
                .collect()
        };
        let mut closed = 0;
        for pty_id in pty_ids {
            let handle = self.ptys.lock().await.get(&pty_id).cloned();
            if let Some(pty) = handle {
                pty.close();
                self.ptys.lock().await.remove(&pty_id);
                closed += 1;
            }
        }
        closed
    }

    /// 关闭某会话的全部 SFTP 会话（先通知服务器再移出注册表）；返回关闭数量。
    pub async fn close_session_sftps(&self, id: &str) -> usize {
        let sftp_ids: Vec<u64> = {
            let sftps = self.sftps.lock().await;
            sftps
                .iter()
                .filter(|(_, sftp)| sftp.session_id == id)
                .map(|(sftp_id, _)| *sftp_id)
                .collect()
        };
        let mut closed = 0;
        for sftp_id in sftp_ids {
            let handle = self.sftps.lock().await.get(&sftp_id).cloned();
            if let Some(sftp) = handle {
                sftp.client.close().await.ok();
                self.sftps.lock().await.remove(&sftp_id);
                closed += 1;
            }
        }
        closed
    }

    pub fn next_sftp_id(&self) -> u64 {
        self.sftp_counter.fetch_add(1, Ordering::Relaxed)
    }

    pub async fn insert_sftp(&self, id: u64, handle: Arc<SftpHandle>) {
        self.sftps.lock().await.insert(id, handle);
    }

    pub async fn sftp(&self, id: u64) -> Result<Arc<SftpHandle>, VigilxError> {
        self.sftps
            .lock()
            .await
            .get(&id)
            .cloned()
            .ok_or_else(|| VigilxError::coded(CODE_SFTP_NOT_CONNECTED, format!("sftp-{id}")))
    }

    pub async fn remove_sftp(&self, id: u64) -> bool {
        self.sftps.lock().await.remove(&id).is_some()
    }

    pub fn next_transfer_id(&self) -> u64 {
        self.transfer_counter.fetch_add(1, Ordering::Relaxed)
    }

    pub async fn insert_transfer(&self, id: u64, record: TransferRecord) {
        self.transfers.lock().await.insert(id, Arc::new(record));
    }

    pub async fn transfer(&self, id: u64) -> Result<Arc<TransferRecord>, VigilxError> {
        self.transfers
            .lock()
            .await
            .get(&id)
            .cloned()
            .ok_or_else(|| VigilxError::coded(CODE_SFTP_NOT_CONNECTED, format!("transfer-{id}")))
    }

    /// 原子认领续传，防止重复点击或多面板同时写同一分片。
    pub async fn claim_resume_transfer(
        &self,
        transfer_id: u64,
    ) -> Result<ResumeClaim, VigilxError> {
        let record = self
            .transfers
            .lock()
            .await
            .get(&transfer_id)
            .cloned()
            .ok_or_else(|| {
                VigilxError::coded(CODE_SFTP_NOT_CONNECTED, format!("transfer-{transfer_id}"))
            })?;
        let mut state = record.state.lock().unwrap();
        if !state.resumable || !matches!(state.state.as_str(), "failed" | "cancelled") {
            return Err(VigilxError::coded(
                CODE_SFTP_OPERATION_FAILED,
                format!("transfer {transfer_id} is not resumable"),
            ));
        }
        let rollback_state = state.clone();
        state.state = "resuming".to_string();
        state.resumable = false;
        let claim = ResumeClaim {
            sftp_id: record.sftp_id,
            session_id: record.session_id.clone(),
            kind: state.kind.clone(),
            remote_path: state.remote_path.clone(),
            local_path: state.local_path.clone(),
            total_bytes: state.total_bytes,
            resume_offset_bytes: state.resume_offset_bytes,
            state: state.clone(),
            rollback_state,
        };
        Ok(claim)
    }

    pub async fn remove_transfer(&self, id: u64) -> bool {
        self.transfers.lock().await.remove(&id).is_some()
    }

    /// resume 认领后的早期失败必须回滚，避免旧记录永久停在 `resuming`。
    pub async fn rollback_resume_transfer(&self, id: u64, state: TransferState) -> bool {
        match self.transfers.lock().await.get(&id).cloned() {
            Some(record) => {
                *record.state.lock().unwrap() = state;
                true
            }
            None => false,
        }
    }

    pub fn transfer_gate(&self) -> Arc<Semaphore> {
        self.transfer_gate.clone()
    }

    /// 全部传输状态（按 id 升序）。
    pub async fn transfer_list(&self) -> Vec<TransferState> {
        let transfers = self.transfers.lock().await;
        let mut states: Vec<(u64, TransferState)> = transfers
            .iter()
            .map(|(id, record)| (*id, record.state.lock().unwrap().clone()))
            .collect();
        states.sort_by_key(|(id, _)| *id);
        states.into_iter().map(|(_, state)| state).collect()
    }

    /// 置位取消标记；运行中的传输在下一块边界中止。
    pub async fn cancel_transfer(&self, id: u64) -> bool {
        let record = self.transfers.lock().await.get(&id).cloned();
        match record {
            Some(record) => {
                record.cancel.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }

    pub fn next_edit_id(&self) -> u64 {
        self.edit_counter.fetch_add(1, Ordering::Relaxed)
    }

    pub async fn insert_edit(&self, id: u64, session: EditSession) {
        self.edits.lock().await.insert(id, Arc::new(session));
    }

    pub async fn edit(&self, id: u64) -> Result<Arc<EditSession>, VigilxError> {
        self.edits
            .lock()
            .await
            .get(&id)
            .cloned()
            .ok_or_else(|| VigilxError::coded(CODE_SFTP_NOT_CONNECTED, format!("edit-{id}")))
    }

    /// 丢弃编辑会话（临时文件由调用方删除）；返回是否存在。
    pub async fn remove_edit(&self, id: u64) -> bool {
        self.edits.lock().await.remove(&id).is_some()
    }

    pub fn next_pty_id(&self) -> u64 {
        self.pty_counter.fetch_add(1, Ordering::Relaxed)
    }

    pub async fn insert_pty(&self, id: u64, handle: Arc<PtyHandle>) {
        self.ptys.lock().await.insert(id, handle);
    }

    pub async fn pty(&self, id: u64) -> Result<Arc<PtyHandle>, VigilxError> {
        self.ptys
            .lock()
            .await
            .get(&id)
            .cloned()
            .ok_or_else(|| VigilxError::coded(CODE_SSH_SESSION_NOT_FOUND, format!("pty {id}")))
    }

    pub async fn remove_pty(&self, id: u64) {
        self.ptys.lock().await.remove(&id);
    }
}

impl PtyHandle {
    pub async fn write(&self, data: &[u8]) -> Result<(), VigilxError> {
        let mut writer = self.writer.lock().await;
        writer
            .write_all(data)
            .await
            .map_err(|error| VigilxError::Ssh(format!("pty write: {error}")))
    }

    pub fn resize(&self, columns: u32, rows: u32) {
        let _ = self.resize_tx.send((columns, rows));
    }

    pub fn close(&self) {
        let _ = self.close_tx.send(());
        self.mark_closed();
    }

    pub fn mark_closed(&self) {
        self.closed.store(true, Ordering::Release);
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }
}

#[cfg(test)]
mod tests {
    use super::{SessionRegistry, TransferRecord};
    use crate::ipc::models::TransferState;
    use std::sync::Arc;
    use tokio::sync::mpsc;
    use tokio::sync::Mutex;
    use vigilx_core::ssh::known_hosts::KnownHosts;

    #[test]
    fn session_ids_are_unique_and_prefixed() {
        let registry = SessionRegistry::new(Arc::new(Mutex::new(
            KnownHosts::load(std::path::Path::new("__none__")).expect("empty known_hosts"),
        )));
        let first = registry.new_session_id();
        let second = registry.new_session_id();
        assert!(first.starts_with("s-") && second.starts_with("s-"));
        assert_ne!(first, second);
    }

    #[tokio::test]
    async fn resume_claim_keeps_the_preclaim_state_for_rollback() {
        let registry = SessionRegistry::new(Arc::new(Mutex::new(
            KnownHosts::load(std::path::Path::new("__none__")).expect("empty known_hosts"),
        )));
        registry
            .insert_transfer(
                7,
                TransferRecord {
                    sftp_id: 3,
                    session_id: "s-a".to_string(),
                    cancel: Arc::new(std::sync::atomic::AtomicBool::new(false)),
                    state: Arc::new(std::sync::Mutex::new(TransferState {
                        id: 7,
                        sftp_id: 3,
                        kind: "download".to_string(),
                        remote_path: "/resume.bin".to_string(),
                        local_path: "resume.bin".to_string(),
                        state: "cancelled".to_string(),
                        bytes_done: 64 * 1024,
                        total_bytes: Some(192 * 1024),
                        error: None,
                        resumable: true,
                        resume_offset_bytes: 64 * 1024,
                    })),
                },
            )
            .await;

        let claim = registry.claim_resume_transfer(7).await.expect("claim");
        assert_eq!(claim.state.state, "resuming");
        assert!(!claim.state.resumable);
        assert_eq!(claim.rollback_state.state, "cancelled");
        assert!(claim.rollback_state.resumable);
        assert_eq!(claim.rollback_state.resume_offset_bytes, 64 * 1024);

        registry
            .rollback_resume_transfer(7, claim.rollback_state.clone())
            .await;
        let restored = registry.transfer_list().await;
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].state, "cancelled");
        assert!(restored[0].resumable);
        assert_eq!(restored[0].resume_offset_bytes, 64 * 1024);
    }

    struct NullWriter;

    impl tokio::io::AsyncWrite for NullWriter {
        fn poll_write(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
            buf: &[u8],
        ) -> std::task::Poll<std::io::Result<usize>> {
            std::task::Poll::Ready(Ok(buf.len()))
        }

        fn poll_flush(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<std::io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn poll_shutdown(
            self: std::pin::Pin<&mut Self>,
            _cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<std::io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }
    }

    fn pty_handle(session: &str) -> (Arc<super::PtyHandle>, mpsc::UnboundedReceiver<()>) {
        let (resize_tx, _resize_rx) = mpsc::unbounded_channel();
        let (close_tx, close_rx) = mpsc::unbounded_channel();
        let handle = Arc::new(super::PtyHandle {
            writer: Arc::new(Mutex::new(Box::new(NullWriter))),
            resize_tx,
            close_tx,
            closed: Arc::new(std::sync::atomic::AtomicBool::new(false)),
            session_id: session.to_string(),
        });
        (handle, close_rx)
    }

    #[tokio::test]
    async fn closing_a_session_signals_every_pty_of_that_session_only() {
        let registry = SessionRegistry::new(Arc::new(Mutex::new(
            KnownHosts::load(std::path::Path::new("__none__")).expect("empty known_hosts"),
        )));
        let (first, mut first_close) = pty_handle("s-a");
        let (second, mut second_close) = pty_handle("s-a");
        let (other, mut other_close) = pty_handle("s-b");
        registry.insert_pty(1, first).await;
        registry.insert_pty(2, second).await;
        registry.insert_pty(3, other).await;

        let closed = registry.close_session_ptys("s-a").await;

        assert_eq!(closed, 2);
        assert!(
            first_close.try_recv().is_ok(),
            "s-a 的 PTY 1 必须收到关闭信号"
        );
        assert!(
            second_close.try_recv().is_ok(),
            "s-a 的 PTY 2 必须收到关闭信号"
        );
        assert!(other_close.try_recv().is_err(), "其它会话的 PTY 不得被关闭");
        assert!(registry.pty(1).await.is_err());
        assert!(registry.pty(2).await.is_err());
        assert!(registry.pty(3).await.is_ok());
    }
}
