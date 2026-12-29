use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use russh::client;
use russh::keys::agent::client::AgentClient;
use russh::keys::PrivateKeyWithHashAlg;
use russh::ChannelMsg;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio::sync::Mutex;

use crate::error::{
    VigilxError, CODE_SSH_AUTH_FAILED, CODE_SSH_CHANNEL_FAILED, CODE_SSH_CONNECT_FAILED,
    CODE_SSH_KEY_LOAD_FAILED, CODE_SSH_TIMEOUT,
};
use crate::ssh::client::{host_key_changed_error, Client, HostKeyVerdict};
use crate::ssh::known_hosts::KnownHosts;
use crate::ssh::proxy::{connect_via_proxy, ProxyConfig};

#[derive(Clone)]
pub enum AuthMethod {
    Password(String),
    KeyboardInteractive(String),
    PrivateKey {
        path: PathBuf,
        passphrase: Option<String>,
    },
    /// 使用本机 ssh-agent（OpenSSH agent；Windows 走命名管道，Unix 走 SSH_AUTH_SOCK）。
    Agent,
}

#[derive(Clone)]
pub struct ConnectOptions {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth: AuthMethod,
    /// 连接 + 认证整体超时（秒）
    pub connect_timeout_secs: u64,
    /// 单条 exec 超时（秒）
    pub exec_timeout_secs: u64,
    /// SOCKS5 / HTTP CONNECT 代理（应用到首跳）。
    pub proxy: Option<ProxyConfig>,
}

impl std::fmt::Debug for AuthMethod {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Password(_) => f.write_str("Password(<redacted>)"),
            Self::KeyboardInteractive(_) => f.write_str("KeyboardInteractive(<redacted>)"),
            Self::PrivateKey {
                path,
                passphrase: _,
            } => f
                .debug_struct("PrivateKey")
                .field("path", path)
                .field("passphrase", &"<redacted>")
                .finish(),
            Self::Agent => f.write_str("Agent"),
        }
    }
}

#[cfg(unix)]
async fn connect_agent() -> Result<AgentClient<tokio::net::UnixStream>, russh::keys::Error> {
    AgentClient::connect_env().await
}

#[cfg(windows)]
async fn connect_agent(
) -> Result<AgentClient<tokio::net::windows::named_pipe::NamedPipeClient>, russh::keys::Error> {
    AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await
}

impl std::fmt::Debug for ConnectOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ConnectOptions")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("user", &self.user)
            .field("auth", &self.auth)
            .field("connect_timeout_secs", &self.connect_timeout_secs)
            .field("exec_timeout_secs", &self.exec_timeout_secs)
            .field("proxy", &self.proxy)
            .finish()
    }
}

/// 跳板链的一跳；每一跳独立认证与主机密钥校验。
#[derive(Clone)]
pub struct JumpHop {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth: AuthMethod,
}

/// 一次 exec 的结果（core 层不做 TS 导出，由 app 层转换为 IPC payload）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExecOutput {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub exit_code: Option<u32>,
    pub duration_ms: u64,
}

pub struct SshSession {
    handle: client::Handle<Client>,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// 服务端公钥 OpenSSH 文本；主机密钥校验通过后由 Client 记录。
    pub host_key: Option<String>,
    exec_timeout_secs: u64,
    pub known_hosts: Arc<Mutex<KnownHosts>>,
    /// 保持跳板会话存活：跳板断开则目标通道断开。
    jump_sessions: Vec<SshSession>,
}

impl std::fmt::Debug for SshSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // handle 是传输层句柄，不含凭据；只报连接元数据。
        f.debug_struct("SshSession")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("user", &self.user)
            .field("exec_timeout_secs", &self.exec_timeout_secs)
            .finish_non_exhaustive()
    }
}

impl SshSession {
    pub async fn connect(
        options: ConnectOptions,
        known_hosts: Arc<Mutex<KnownHosts>>,
    ) -> Result<Self, VigilxError> {
        Self::connect_with_acceptance(options, known_hosts, None).await
    }

    pub async fn connect_with_acceptance(
        options: ConnectOptions,
        known_hosts: Arc<Mutex<KnownHosts>>,
        accepted_host_key: Option<String>,
    ) -> Result<Self, VigilxError> {
        let stream = match &options.proxy {
            Some(proxy) => connect_via_proxy(proxy, &options.host, options.port).await?,
            None => TcpStream::connect((options.host.as_str(), options.port))
                .await
                .map_err(|error| {
                    VigilxError::coded(
                        CODE_SSH_CONNECT_FAILED,
                        format!("{}:{}: {error}", options.host, options.port),
                    )
                })?,
        };
        Self::connect_stream(stream, options, known_hosts, Vec::new(), accepted_host_key).await
    }

    /// 通过跳板链连接目标（链上每一跳独立认证 / 主机密钥校验；目标经最后一跳 direct-tcpip）。
    pub async fn connect_via_jump(
        hops: Vec<JumpHop>,
        options: ConnectOptions,
        known_hosts: Arc<Mutex<KnownHosts>>,
    ) -> Result<Self, VigilxError> {
        Self::connect_via_jump_with_acceptance(hops, options, known_hosts, None).await
    }

    pub async fn connect_via_jump_with_acceptance(
        hops: Vec<JumpHop>,
        options: ConnectOptions,
        known_hosts: Arc<Mutex<KnownHosts>>,
        accepted_host_key: Option<String>,
    ) -> Result<Self, VigilxError> {
        if hops.is_empty() {
            return Self::connect_with_acceptance(options, known_hosts, accepted_host_key).await;
        }
        let per_hop_options = |hop: &JumpHop| ConnectOptions {
            host: hop.host.clone(),
            port: hop.port,
            user: hop.user.clone(),
            auth: hop.auth.clone(),
            connect_timeout_secs: options.connect_timeout_secs,
            exec_timeout_secs: options.exec_timeout_secs,
            proxy: options.proxy.clone(),
        };
        let mut jump_sessions = Vec::new();
        let mut current = Self::connect(per_hop_options(&hops[0]), known_hosts.clone()).await?;
        for hop in &hops[1..] {
            let channel = current
                .handle
                .channel_open_direct_tcpip(hop.host.clone(), hop.port as u32, "127.0.0.1", 0)
                .await
                .map_err(|error| {
                    VigilxError::coded(
                        CODE_SSH_CHANNEL_FAILED,
                        format!("direct-tcpip to {}:{}: {error}", hop.host, hop.port),
                    )
                })?;
            let stream = channel.into_stream();
            let next = Self::connect_stream(
                stream,
                per_hop_options(hop),
                known_hosts.clone(),
                Vec::new(),
                None,
            )
            .await?;
            jump_sessions.push(current);
            current = next;
        }
        let channel = current
            .handle
            .channel_open_direct_tcpip(options.host.clone(), options.port as u32, "127.0.0.1", 0)
            .await
            .map_err(|error| {
                VigilxError::coded(
                    CODE_SSH_CHANNEL_FAILED,
                    format!(
                        "direct-tcpip to {}:{} via jump chain: {error}",
                        options.host, options.port
                    ),
                )
            })?;
        let stream = channel.into_stream();
        jump_sessions.push(current);
        Self::connect_stream(
            stream,
            options,
            known_hosts,
            jump_sessions,
            accepted_host_key,
        )
        .await
    }

    /// 查看跳板链（诊断 / 状态展示用）。
    pub fn jump_sessions(&self) -> &[SshSession] {
        &self.jump_sessions
    }

    /// 在任意已建立的流上建立 SSH 会话（direct / jump 通道 / 代理统一入口）。
    pub async fn connect_stream<S>(
        stream: S,
        options: ConnectOptions,
        known_hosts: Arc<Mutex<KnownHosts>>,
        jump_sessions: Vec<SshSession>,
        accepted_host_key: Option<String>,
    ) -> Result<Self, VigilxError>
    where
        S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    {
        let verdict = Arc::new(Mutex::new(None));
        let host_key = Arc::new(Mutex::new(None::<String>));
        if let Some(key) = accepted_host_key {
            known_hosts
                .lock()
                .await
                .replace(&options.host, options.port, &key)?;
        }
        let handler = Client {
            host: options.host.clone(),
            port: options.port,
            known_hosts: known_hosts.clone(),
            verdict: verdict.clone(),
            host_key: host_key.clone(),
        };
        let config = client::Config {
            inactivity_timeout: Some(Duration::from_secs(300)),
            keepalive_interval: Some(Duration::from_secs(15)),
            keepalive_max: 3,
            ..Default::default()
        };
        let host = options.host.clone();
        let port = options.port;
        let user = options.user.clone();
        let connect = async {
            let handle = match client::connect_stream(Arc::new(config), stream, handler).await {
                Ok(handle) => handle,
                Err(error) => {
                    // 主机密钥变更时 russh 以连接失败返回；优先按变更报告，而不是笼统的连接失败。
                    let verdict_snapshot = verdict.lock().await;
                    if let Some(changed @ HostKeyVerdict::Changed { .. }) = verdict_snapshot.clone()
                    {
                        return Err(host_key_changed_error(&changed));
                    }
                    return Err(VigilxError::coded(
                        CODE_SSH_CONNECT_FAILED,
                        format!("{}:{}: {error}", options.host, options.port),
                    ));
                }
            };
            let verdict_snapshot = verdict.lock().await.clone();
            match verdict_snapshot {
                None | Some(HostKeyVerdict::Trusted) => Ok(handle),
                Some(HostKeyVerdict::Changed { .. }) => Err(host_key_changed_error(
                    verdict_snapshot.as_ref().expect("changed verdict present"),
                )),
            }
        };
        // 连接 + 认证都必须落在 connect_timeout_secs 内：认证挂起不能绕过总超时。
        let authenticated = async {
            let handle = connect.await?;
            let mut session = Self {
                handle,
                host: host.clone(),
                port,
                user: user.clone(),
                exec_timeout_secs: options.exec_timeout_secs,
                host_key: host_key.lock().await.clone(),
                known_hosts: known_hosts.clone(),
                jump_sessions,
            };
            session.authenticate(&options.auth).await?;
            Ok::<Self, VigilxError>(session)
        };
        let session = tokio::time::timeout_at(
            tokio::time::Instant::now() + Duration::from_secs(options.connect_timeout_secs),
            authenticated,
        )
        .await
        .map_err(|_| {
            VigilxError::coded(
                CODE_SSH_TIMEOUT,
                format!(
                    "connect+auth to {}:{} exceeded {}s",
                    host, port, options.connect_timeout_secs
                ),
            )
        })??;
        Ok(session)
    }

    async fn authenticate(&mut self, auth: &AuthMethod) -> Result<(), VigilxError> {
        let user = self.user.clone();

        use russh::client::KeyboardInteractiveAuthResponse;
        match auth {
            AuthMethod::Password(password) => {
                let result = self
                    .handle
                    .authenticate_password(user.clone(), password.clone())
                    .await
                    .map_err(|error| auth_fail(&user, error.to_string()))?;
                if result.success() {
                    Ok(())
                } else {
                    Err(auth_fail(&user, "server rejected the password"))
                }
            }
            AuthMethod::KeyboardInteractive(password) => {
                let mut reply = self
                    .handle
                    .authenticate_keyboard_interactive_start(user.clone(), None::<String>)
                    .await
                    .map_err(|error| auth_fail(&user, error.to_string()))?;
                loop {
                    reply = match reply {
                        KeyboardInteractiveAuthResponse::Success => return Ok(()),
                        KeyboardInteractiveAuthResponse::Failure { .. } => {
                            return Err(auth_fail(&user, "keyboard-interactive rejected"));
                        }
                        KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                            // 只对首个 prompt 回密码；后续 prompt（如 OTP / 二次验证）留空。
                            let mut responses = vec![String::new(); prompts.len()];
                            if !responses.is_empty() {
                                responses[0] = password.clone();
                            }
                            self.handle
                                .authenticate_keyboard_interactive_respond(responses)
                                .await
                                .map_err(|error| auth_fail(&user, error.to_string()))?
                        }
                    };
                }
            }
            AuthMethod::PrivateKey { path, passphrase } => {
                let key =
                    russh::keys::load_secret_key(path, passphrase.as_deref()).map_err(|error| {
                        VigilxError::coded(
                            CODE_SSH_KEY_LOAD_FAILED,
                            format!("{}: {error}", path.display()),
                        )
                    })?;
                let hash = self
                    .handle
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|error| auth_fail(&user, error.to_string()))?
                    .flatten();
                let result = self
                    .handle
                    .authenticate_publickey(
                        user.clone(),
                        PrivateKeyWithHashAlg::new(Arc::new(key), hash),
                    )
                    .await
                    .map_err(|error| auth_fail(&user, error.to_string()))?;
                if result.success() {
                    Ok(())
                } else {
                    Err(auth_fail(&user, "server rejected the public key"))
                }
            }
            AuthMethod::Agent => {
                let mut agent = connect_agent()
                    .await
                    .map_err(|error| auth_fail(&user, format!("ssh agent: {error}")))?;
                let identities = agent
                    .request_identities()
                    .await
                    .map_err(|error| auth_fail(&user, format!("ssh agent identities: {error}")))?;
                let Some(identity) = identities.into_iter().next() else {
                    return Err(auth_fail(&user, "ssh agent has no identities"));
                };
                let key = identity.public_key().into_owned();
                let hash = self
                    .handle
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|error| auth_fail(&user, error.to_string()))?
                    .flatten();
                let result = self
                    .handle
                    .authenticate_publickey_with(user.clone(), key, hash, &mut agent)
                    .await
                    .map_err(|error| auth_fail(&user, format!("ssh agent sign: {error}")))?;
                if result.success() {
                    Ok(())
                } else {
                    Err(auth_fail(&user, "server rejected the agent key"))
                }
            }
        }
    }

    /// 执行单条命令并收集输出。命令必须自行结束（服务器侧不会代为超时）。
    pub async fn exec(&mut self, command: &str) -> Result<ExecOutput, VigilxError> {
        let started = std::time::Instant::now();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(self.exec_timeout_secs);
        let mut channel = self.handle.channel_open_session().await.map_err(|error| {
            VigilxError::coded(CODE_SSH_CHANNEL_FAILED, format!("open session: {error}"))
        })?;
        channel.exec(true, command).await.map_err(|error| {
            VigilxError::coded(CODE_SSH_CHANNEL_FAILED, format!("exec: {error}"))
        })?;

        let mut output = ExecOutput {
            stdout: Vec::new(),
            stderr: Vec::new(),
            exit_code: None,
            duration_ms: 0,
        };
        loop {
            let message = tokio::time::timeout_at(deadline, channel.wait())
                .await
                .map_err(|_| {
                    VigilxError::coded(
                        CODE_SSH_TIMEOUT,
                        format!("exec exceeded {}s: {command}", self.exec_timeout_secs),
                    )
                })?;
            let Some(message) = message else { break };
            match message {
                ChannelMsg::Data { data } => output.stdout.extend(data.iter()),
                ChannelMsg::ExtendedData { data, .. } => output.stderr.extend(data.iter()),
                ChannelMsg::ExitStatus { exit_status } => output.exit_code = Some(exit_status),
                ChannelMsg::Eof | ChannelMsg::Close => break,
                _ => {}
            }
        }
        output.duration_ms = started.elapsed().as_millis() as u64;
        Ok(output)
    }

    /// 打开 PTY + shell（交互终端入口）。返回的 Channel 由调用方驱动读循环。
    pub async fn open_pty(
        &mut self,
        columns: u32,
        rows: u32,
    ) -> Result<russh::Channel<russh::client::Msg>, VigilxError> {
        let channel = self.handle.channel_open_session().await.map_err(|error| {
            VigilxError::coded(CODE_SSH_CHANNEL_FAILED, format!("open session: {error}"))
        })?;
        channel
            .request_pty(true, "xterm-256color", columns, rows, 0, 0, &[])
            .await
            .map_err(|error| {
                VigilxError::coded(CODE_SSH_CHANNEL_FAILED, format!("pty: {error}"))
            })?;
        channel.request_shell(true).await.map_err(|error| {
            VigilxError::coded(CODE_SSH_CHANNEL_FAILED, format!("shell: {error}"))
        })?;
        Ok(channel)
    }

    /// 打开干净的 session 通道（SFTP 等子系统握手入口；不走 PTY）。
    pub async fn open_session_channel(
        &mut self,
    ) -> Result<russh::Channel<russh::client::Msg>, VigilxError> {
        self.handle.channel_open_session().await.map_err(|error| {
            VigilxError::coded(CODE_SSH_CHANNEL_FAILED, format!("open session: {error}"))
        })
    }

    pub async fn disconnect(&mut self) {
        let _ = self
            .handle
            .disconnect(russh::Disconnect::ByApplication, "", "en")
            .await;
    }
}

/// 认证失败的统一错误码（带用户名，不含密码）。
fn auth_fail(user: &str, detail: impl AsRef<str>) -> VigilxError {
    VigilxError::coded(CODE_SSH_AUTH_FAILED, format!("{user}: {}", detail.as_ref()))
}

#[cfg(test)]
mod tests {
    use super::{AuthMethod, ConnectOptions};

    #[test]
    fn debug_output_never_contains_secrets() {
        let options = ConnectOptions {
            host: "h".into(),
            port: 22,
            user: "u".into(),
            auth: AuthMethod::Password("placeholder-secret".into()),
            connect_timeout_secs: 1,
            exec_timeout_secs: 1,
            proxy: None,
        };
        let text = format!("{options:?}");
        assert!(
            !text.contains("placeholder-secret"),
            "Debug 泄露了密码：{text}"
        );
        assert!(text.contains("<redacted>"));

        let key = AuthMethod::PrivateKey {
            path: "/keys/id_ed25519".into(),
            passphrase: Some("placeholder-passphrase".into()),
        };
        let text = format!("{key:?}");
        assert!(
            !text.contains("placeholder-passphrase"),
            "Debug 泄露了口令：{text}"
        );
        assert!(
            text.contains("/keys/id_ed25519"),
            "私钥路径不是秘密，应保留"
        );
    }
}
