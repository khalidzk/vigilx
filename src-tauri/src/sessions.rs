//! SSH 会话与 PTY 注册表（app 层）。核心连接逻辑在 `vigilx_core::ssh`。
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

use tokio::io::{AsyncWrite, AsyncWriteExt};
use tokio::sync::{mpsc, Mutex};
use vigilx_core::error::{VigilxError, CODE_SSH_SESSION_NOT_FOUND};
use vigilx_core::ssh::known_hosts::KnownHosts;
use vigilx_core::ssh::session::SshSession;

pub type BoxedPtyWriter = Box<dyn AsyncWrite + Unpin + Send>;

/// 一个 PTY 的可写端 + 控制句柄；读端由后台任务独占。
pub struct PtyHandle {
    pub writer: Arc<Mutex<BoxedPtyWriter>>,
    pub resize_tx: mpsc::UnboundedSender<(u32, u32)>,
    pub close_tx: mpsc::UnboundedSender<()>,
    pub closed: Arc<AtomicBool>,
    pub session_id: String,
}

pub struct SessionRegistry {
    sessions: Mutex<HashMap<String, Arc<Mutex<SshSession>>>>,
    ptys: Mutex<HashMap<u64, Arc<PtyHandle>>>,
    pub known_hosts: Arc<Mutex<KnownHosts>>,
    session_counter: AtomicU64,
    pty_counter: AtomicU64,
}

impl SessionRegistry {
    pub fn new(known_hosts: Arc<Mutex<KnownHosts>>) -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            ptys: Mutex::new(HashMap::new()),
            known_hosts,
            session_counter: AtomicU64::new(1),
            pty_counter: AtomicU64::new(1),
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
    use super::SessionRegistry;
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
