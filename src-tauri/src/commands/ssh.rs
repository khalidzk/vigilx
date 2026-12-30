use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use russh::ChannelMsg;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;

use vigilx_core::error::{VigilxError, CODE_SSH_AUTH_FAILED, CODE_SSH_CONNECT_FAILED};
use vigilx_core::ssh::proxy::ProxyConfig;
use vigilx_core::ssh::session::{AuthMethod, ConnectOptions, JumpHop};

use crate::ipc::models::{
    ConnectHop, ConnectRequest, ConnectResult, PtyOpened, SshClosedEvent, SshExecResult,
    SshOutputEvent,
};
use crate::sessions::PtyHandle;
use crate::ssh_sessions::SshSessions;
use std::sync::Arc;

fn auth_method_from(
    auth_kind: &str,
    secret: &Option<String>,
    key_path: &Option<String>,
) -> Result<AuthMethod, VigilxError> {
    match auth_kind {
        "password" => Ok(AuthMethod::Password(secret.clone().unwrap_or_default())),
        "keyboard-interactive" => Ok(AuthMethod::KeyboardInteractive(
            secret.clone().unwrap_or_default(),
        )),
        "key" => Ok(AuthMethod::PrivateKey {
            path: PathBuf::from(key_path.clone().unwrap_or_default()),
            passphrase: secret.clone(),
        }),
        "agent" => Ok(AuthMethod::Agent),
        other => Err(VigilxError::coded(
            CODE_SSH_AUTH_FAILED,
            format!("unknown auth kind: {other}"),
        )),
    }
}

use std::path::PathBuf;

fn auth_method(request: &ConnectRequest) -> Result<AuthMethod, VigilxError> {
    auth_method_from(&request.auth_kind, &request.secret, &request.key_path)
}

fn proxy_config(request: &ConnectRequest) -> Result<Option<ProxyConfig>, VigilxError> {
    let Some(kind) = request.proxy_kind.as_deref() else {
        return Ok(None);
    };
    let Some(address) = request.proxy_address.as_deref() else {
        return Err(VigilxError::coded(
            CODE_SSH_CONNECT_FAILED,
            "proxy kind set but address missing",
        ));
    };
    let Some(port) = request.proxy_port else {
        return Err(VigilxError::coded(
            CODE_SSH_CONNECT_FAILED,
            "proxy kind set but port missing",
        ));
    };
    let Some(kind) = ProxyConfig::parse_kind(kind) else {
        return Err(VigilxError::coded(
            CODE_SSH_CONNECT_FAILED,
            format!("unknown proxy kind: {kind}"),
        ));
    };
    Ok(Some(ProxyConfig {
        kind,
        host: address.to_string(),
        port,
        username: None,
        password: None,
    }))
}

fn jump_hops(request: &ConnectRequest) -> Result<Vec<JumpHop>, VigilxError> {
    request
        .jump_hosts
        .iter()
        .map(|hop: &ConnectHop| {
            Ok(JumpHop {
                host: hop.host.clone(),
                port: hop.port,
                user: hop.user.clone(),
                auth: auth_method_from(&hop.auth_kind, &hop.secret, &hop.key_path)?,
            })
        })
        .collect()
}

/// 连接主机（password / 键盘交互 / 私钥）；主机密钥按 TOFU 校验。
#[tauri::command]
pub async fn connect_ssh(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    diagnostics: State<'_, std::sync::Arc<crate::diagnostics::Diagnostics>>,
    request: ConnectRequest,
) -> Result<ConnectResult, VigilxError> {
    let accepted_host_key = if let Some(key) = request.accepted_host_key.as_deref() {
        if key.trim().is_empty() {
            return Err(VigilxError::coded(
                vigilx_core::error::CODE_SSH_HOST_KEY_CHANGED,
                "accepted host key is empty",
            ));
        }
        crate::audit::record(
            &app,
            &sessions.audit,
            "host_key_accepted",
            &format!("{}:{}", request.host, request.port),
            serde_json::json!({ "hostKey": key.trim(), "confirmed": true }),
        );
        Some(key.trim().to_string())
    } else {
        None
    };
    let options = ConnectOptions {
        host: request.host.clone(),
        port: request.port,
        user: request.user.clone(),
        auth: auth_method(&request)?,
        connect_timeout_secs: 15,
        exec_timeout_secs: 30,
        proxy: proxy_config(&request)?,
    };
    let hops = jump_hops(&request)?;
    let session = match vigilx_core::ssh::session::SshSession::connect_via_jump_with_acceptance(
        hops,
        options,
        sessions.registry.known_hosts.clone(),
        accepted_host_key,
    )
    .await
    {
        Ok(session) => session,
        Err(error) => {
            let _ = diagnostics.log(
                "WARN",
                "session",
                // PRD-SET-005：不记录主机名 / 地址，只落稳定错误码。
                &format!("connect failed code={}", error.code()),
            );
            return Err(error);
        }
    };
    let host_key = session.host_key.clone();
    let session_id = sessions.registry.new_session_id();
    sessions
        .registry
        .insert_session(session_id.clone(), session)
        .await;
    let _ = diagnostics.log("INFO", "session", &format!("open session={session_id}"));
    crate::audit::record(
        &app,
        &sessions.audit,
        "session_open",
        &session_id,
        serde_json::json!({ "host": request.host, "port": request.port, "user": request.user }),
    );
    Ok(ConnectResult {
        session_id,
        host: request.host,
        port: request.port,
        user: request.user,
        host_key,
    })
}

/// 在会话上执行单条命令并收集输出。
#[tauri::command]
pub async fn exec_ssh(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    diagnostics: State<'_, std::sync::Arc<crate::diagnostics::Diagnostics>>,
    session_id: String,
    command: String,
) -> Result<SshExecResult, VigilxError> {
    let session = sessions.registry.session(&session_id).await?;
    let started = std::time::Instant::now();
    let exec_result = session.lock().await.exec(&command).await;
    match exec_result {
        Ok(output) => {
            crate::audit::record(
                &app,
                &sessions.audit,
                "command_exec",
                &session_id,
                crate::audit::exec_audit_detail(
                    &command,
                    output.exit_code,
                    output.duration_ms,
                    None,
                ),
            );
            Ok(SshExecResult {
                stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
                exit_code: output.exit_code,
                duration_ms: output.duration_ms,
            })
        }
        Err(error) => {
            // PRD-SET-005：不记录命令 / 终端内容；message 可能含命令原文，只落稳定 code。
            let _ = diagnostics.log("ERROR", "exec", &format!("code={}", error.code()));
            crate::audit::record(
                &app,
                &sessions.audit,
                "command_exec",
                &session_id,
                crate::audit::exec_audit_detail(
                    &command,
                    None,
                    started.elapsed().as_millis() as u64,
                    Some(error.code()),
                ),
            );
            Err(error)
        }
    }
}

/// 打开 PTY + shell；读循环独占通道，输出经 `terminal://output` 事件推送（base64，二进制安全）。
#[tauri::command]
pub async fn open_pty(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    session_id: String,
    columns: u32,
    rows: u32,
) -> Result<PtyOpened, VigilxError> {
    let session = sessions.registry.session(&session_id).await?;
    let mut channel = session.lock().await.open_pty(columns, rows).await?;
    let channel_id = sessions.registry.next_pty_id();
    let writer = Arc::new(Mutex::new(
        Box::new(channel.make_writer()) as Box<dyn tokio::io::AsyncWrite + Unpin + Send>
    ));
    let (resize_tx, mut resize_rx) = tokio::sync::mpsc::unbounded_channel();
    let (close_tx, mut close_rx) = tokio::sync::mpsc::unbounded_channel();
    let closed = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let registry = sessions.registry.clone();
    let handle = Arc::new(PtyHandle {
        writer,
        resize_tx,
        close_tx,
        closed,
        session_id: session_id.clone(),
    });
    sessions.registry.insert_pty(channel_id, handle).await;

    let app_for_task = app.clone();
    tokio::spawn(async move {
        let mut exit_code: Option<u32> = None;
        let mut local_close = false;
        loop {
            tokio::select! {
                message = channel.wait() => {
                    match message {
                        Some(ChannelMsg::Data { data }) => {
                            let _ = app_for_task.emit(
                                "terminal://output",
                                SshOutputEvent {
                                    channel_id,
                                    data_base64: BASE64.encode(&data),
                                    stderr: false,
                                },
                            );
                        }
                        Some(ChannelMsg::ExtendedData { data, .. }) => {
                            let _ = app_for_task.emit(
                                "terminal://output",
                                SshOutputEvent {
                                    channel_id,
                                    data_base64: BASE64.encode(&data),
                                    stderr: true,
                                },
                            );
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => {
                            exit_code = Some(exit_status);
                        }
                        Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                        _ => {}
                    }
                }
                Some((columns, rows)) = resize_rx.recv() => {
                    let _ = channel.window_change(columns, rows, 0, 0).await;
                }
                _ = close_rx.recv() => {
                    local_close = true;
                    break;
                }
            }
        }
        if local_close {
            // russh 丢弃 Channel 不会向服务端发 SSH close；必须显式关闭，避免远端 shell 泄漏。
            let _ = channel.close().await;
        }
        registry.remove_pty(channel_id).await;
        let _ = app_for_task.emit(
            "terminal://closed",
            SshClosedEvent {
                channel_id,
                exit_code,
            },
        );
    });

    Ok(PtyOpened { channel_id })
}

/// 向 PTY 写入终端输入。
#[tauri::command]
pub async fn write_pty(
    sessions: State<'_, SshSessions>,
    channel_id: u64,
    data: String,
) -> Result<(), VigilxError> {
    let pty = sessions.registry.pty(channel_id).await?;
    pty.write(data.as_bytes()).await
}

/// 通知远端终端尺寸变化。
#[tauri::command]
pub async fn resize_pty(
    sessions: State<'_, SshSessions>,
    channel_id: u64,
    columns: u32,
    rows: u32,
) -> Result<(), VigilxError> {
    let pty = sessions.registry.pty(channel_id).await?;
    pty.resize(columns, rows);
    Ok(())
}

/// 关闭 PTY。
#[tauri::command]
pub async fn close_pty(
    sessions: State<'_, SshSessions>,
    channel_id: u64,
) -> Result<(), VigilxError> {
    let pty = sessions.registry.pty(channel_id).await?;
    pty.close();
    sessions.registry.remove_pty(channel_id).await;
    Ok(())
}

/// 关闭会话（同时断开其全部 PTY）。
#[tauri::command]
pub async fn close_session(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    diagnostics: State<'_, std::sync::Arc<crate::diagnostics::Diagnostics>>,
    facts_cache: State<'_, crate::commands::facts::FactsCache>,
    session_id: String,
) -> Result<bool, VigilxError> {
    let removed = sessions.registry.remove_session(&session_id).await;
    facts_cache.remove(&session_id).await;
    if removed {
        let _ = diagnostics.log("INFO", "session", &format!("close session={session_id}"));
        crate::audit::record(
            &app,
            &sessions.audit,
            "session_close",
            &session_id,
            serde_json::json!({}),
        );
    }
    Ok(removed)
}
