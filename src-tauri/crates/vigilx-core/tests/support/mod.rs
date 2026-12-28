//! 进程内 russh 服务端：SSH 集成测试的唯一目标（红线：不连真实主机）。
//! 行为：密码 / 公钥 / 键盘交互三种认证；exec 回显命令并返回 0；PTY shell 回显输入（\r → \r\n）。
#![allow(dead_code)]

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use russh::server::{
    Auth, ChannelOpenHandle, Msg, PublicKeyOffer, Server as _, Session, VerifiedPublicKey,
};
use russh::{Channel, ChannelId, Disconnect};
use tokio::sync::Mutex;

pub const TEST_USER: &str = "vigilx";
pub const TEST_PASSWORD: &str = "dev-only-placeholder";

pub mod sftp_server;

#[derive(Clone, Default)]
pub struct TestServerState {
    pub user: String,
    pub password: String,
    /// 允许登录的客户端公钥（OpenSSH 文本格式）
    pub allowed_public_keys: Vec<String>,
    /// exec 命令名含 "trickle" 时每 200ms 发一个字节，模拟持续输出
    pub trickle_exec: bool,
    /// password 认证阶段挂起 30 秒不响应，验证连接总超时覆盖认证
    pub hang_auth: bool,
    /// keyboard-interactive 的 prompt 数量（默认 1）
    pub keyboard_prompts: usize,
    /// 配置后 "sftp" 子系统由进程内磁盘型服务端提供（chroot 到该目录）
    pub sftp_root: Option<PathBuf>,
    /// 模拟不支持 setstat 的受限 SFTP 网关
    pub reject_sftp_setstat: bool,
}

#[derive(Clone)]
pub struct TestServer {
    pub state: Arc<Mutex<TestServerState>>,
    pub sessions: Arc<Mutex<HashMap<usize, (ChannelId, russh::server::Handle)>>>,
    pub open_channels: Arc<Mutex<HashMap<ChannelId, Channel<Msg>>>>,
    /// 该连接上正在跑 SFTP 子系统的通道：其数据进 SFTP 服务端，不能走 shell 回显。
    pub sftp_channel: Option<ChannelId>,
    pub id: usize,
}

impl russh::server::Server for TestServer {
    type Handler = Self;
    fn new_client(&mut self, _addr: Option<std::net::SocketAddr>) -> Self::Handler {
        let mut handler = self.clone();
        handler.id += 1;
        handler
    }
    fn handle_session_error(&mut self, error: <Self::Handler as russh::server::Handler>::Error) {
        eprintln!("test sshd session error: {error}");
    }
}

impl russh::server::Handler for TestServer {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        if self.state.lock().await.hang_auth {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
        let state = self.state.lock().await;
        let ok = user == state.user && password == state.password;
        Ok(if ok { Auth::Accept } else { Auth::reject() })
    }

    async fn auth_publickey_offered(
        &mut self,
        _user: &str,
        offer: PublicKeyOffer<'_>,
    ) -> Result<Auth, Self::Error> {
        // 出示阶段只做"是否继续"的筛选；真正的授权只看带签名的 auth_publickey。
        let state = self.state.lock().await;
        let Ok(presented) = offer.public_key.to_openssh() else {
            return Ok(Auth::reject());
        };
        let allowed = state
            .allowed_public_keys
            .iter()
            .any(|key| key == &presented);
        Ok(if allowed {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn auth_publickey(
        &mut self,
        _user: &str,
        key: VerifiedPublicKey<'_>,
    ) -> Result<Auth, Self::Error> {
        let state = self.state.lock().await;
        let Ok(presented) = key.public_key.to_openssh() else {
            return Ok(Auth::reject());
        };
        let ok = state
            .allowed_public_keys
            .iter()
            .any(|allowed| allowed == &presented);
        Ok(if ok { Auth::Accept } else { Auth::reject() })
    }

    async fn auth_keyboard_interactive<'a>(
        &'a mut self,
        _user: &str,
        _submethods: &str,
        response: Option<russh::server::Response<'a>>,
    ) -> Result<Auth, Self::Error> {
        let Some(response) = response else {
            let prompt_count = self.state.lock().await.keyboard_prompts.max(1);
            return Ok(Auth::Partial {
                name: "Password".into(),
                instructions: "输入测试密码".into(),
                prompts: Cow::Owned(
                    (0..prompt_count)
                        .map(|_| (Cow::Borrowed("Password: "), false))
                        .collect(),
                ),
            });
        };
        let answer: Vec<u8> = response.flat_map(|bytes| bytes.to_vec()).collect();
        let expected = self.state.lock().await.password.clone().into_bytes();
        Ok(if answer == expected {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn channel_open_session(
        &mut self,
        channel: Channel<Msg>,
        reply: ChannelOpenHandle,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.sessions
            .lock()
            .await
            .insert(self.id, (channel.id(), session.handle()));
        self.open_channels
            .lock()
            .await
            .insert(channel.id(), channel);
        reply.accept().await;
        Ok(())
    }

    async fn subsystem_request(
        &mut self,
        channel_id: ChannelId,
        name: &str,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        let sftp_root = self.state.lock().await.sftp_root.clone();
        let Some(root) = sftp_root else {
            session.channel_failure(channel_id)?;
            return Ok(());
        };
        if name != "sftp" {
            session.channel_failure(channel_id)?;
            return Ok(());
        }
        let channel = self.open_channels.lock().await.remove(&channel_id);
        let Some(channel) = channel else {
            session.channel_failure(channel_id)?;
            return Ok(());
        };
        self.sftp_channel = Some(channel_id);
        session.channel_success(channel_id)?;
        let stream = channel.into_stream();
        russh_sftp::server::run(
            stream,
            sftp_server::SftpServer::new(root, self.state.lock().await.reject_sftp_setstat),
        )
        .await;
        Ok(())
    }

    async fn pty_request(
        &mut self,
        channel: ChannelId,
        _term: &str,
        _col_width: u32,
        _row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        _modes: &[(russh::Pty, u32)],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        // PTY / shell / exec 通道不走 SFTP：移出暂存表，数据只经 handler 回显。
        self.open_channels.lock().await.remove(&channel);
        session.channel_success(channel)?;
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.open_channels.lock().await.remove(&channel);
        session.channel_success(channel)?;
        session.data(channel, &b"test-shell ready\r\n"[..])?;
        Ok(())
    }

    async fn exec_request(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.open_channels.lock().await.remove(&channel);
        session.channel_success(channel)?;
        let command = String::from_utf8_lossy(data).to_string();
        if command.contains("trickle") && self.state.lock().await.trickle_exec {
            let handle = session.handle();
            tokio::spawn(async move {
                for _ in 0..150 {
                    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                    if handle.data(channel, &b"x"[..]).await.is_err() {
                        break;
                    }
                }
            });
            return Ok(());
        }
        if command.contains("secret-stderr") {
            session.extended_data(channel, 1, &b"warn: stderr line\n"[..])?;
        }
        let exit_code = if command.contains("exit-7") { 7 } else { 0 };
        let stdout = format!("echo:{command}\n").into_bytes();
        session.data(channel, stdout)?;
        session.exit_status_request(channel, exit_code)?;
        session.eof(channel)?;
        session.close(channel)?;
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        if self.sftp_channel == Some(channel) {
            // SFTP 子系统通道：字节已由 russh_sftp::server::run 消费，回显会污染协议流。
            return Ok(());
        }
        if data == [3] {
            // Ctrl+C 结束测试 shell
            session.close(channel)?;
            return Ok(());
        }
        let echoed = String::from_utf8_lossy(data)
            .replace('\r', "\r\n")
            .into_bytes();
        session.data(channel, echoed)?;
        Ok(())
    }
}

use std::borrow::Cow;

/// 启动测试服务端，返回 (地址, 共享状态, 运行句柄)。
pub async fn start_test_server(
    state: TestServerState,
) -> std::io::Result<(
    std::net::SocketAddr,
    Arc<Mutex<TestServerState>>,
    russh::server::RunningServerHandle,
)> {
    let config = russh::server::Config {
        inactivity_timeout: Some(std::time::Duration::from_secs(60)),
        auth_rejection_time: std::time::Duration::from_millis(50),
        auth_rejection_time_initial: Some(std::time::Duration::from_millis(0)),
        keys: vec![russh::keys::PrivateKey::random(
            &mut rand::rng(),
            russh::keys::Algorithm::Ed25519,
        )
        .expect("生成服务端密钥")],
        ..Default::default()
    };
    let shared = Arc::new(Mutex::new(state));
    let socket = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
    let local = socket.local_addr()?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let server_state = shared.clone();
    tokio::spawn(async move {
        let mut server = TestServer {
            state: server_state,
            sessions: Arc::new(Mutex::new(HashMap::new())),
            open_channels: Arc::new(Mutex::new(HashMap::new())),
            sftp_channel: None,
            id: 0,
        };
        let running = server.run_on_socket(Arc::new(config), &socket);
        let _ = tx.send(running.handle());
        let _ = running.await;
    });
    let handle = rx
        .await
        .map_err(|_| std::io::Error::other("server did not start"))?;
    Ok((local, shared, handle))
}

pub async fn disconnect_quietly(handle: &russh::client::Handle<impl russh::client::Handler>) {
    let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
}
