//! SSH 集成测试：进程内 russh 服务端 + 临时密钥 / 临时 known_hosts（红线：不连真实主机）。
mod support;

use std::sync::Arc;
use std::time::Duration;

use russh::ChannelMsg;
use russh_sftp::protocol::FileAttributes;
use tokio::sync::Mutex;
use vigilx_core::error::{
    VigilxError, CODE_SSH_AUTH_FAILED, CODE_SSH_HOST_KEY_CHANGED, CODE_SSH_TIMEOUT,
};
use vigilx_core::ssh::known_hosts::KnownHosts;
use vigilx_core::ssh::session::{AuthMethod, ConnectOptions, SshSession};
use vigilx_core::ssh::sftp::SftpClient;

use support::{start_test_server, TestServerState, TEST_PASSWORD, TEST_USER};

struct Fixture {
    known_hosts: Arc<Mutex<KnownHosts>>,
    port: u16,
    _dir: tempfile::TempDir,
    _server: russh::server::RunningServerHandle,
}

async fn fixture(state: TestServerState) -> Fixture {
    let dir = tempfile::tempdir().expect("临时目录");
    let known_hosts_path = dir.path().join("known_hosts.json");
    let known_hosts = Arc::new(Mutex::new(
        KnownHosts::load(&known_hosts_path).expect("known_hosts 必须可加载"),
    ));
    let (addr, _shared, handle) = start_test_server(state).await.expect("测试服务端必须启动");
    Fixture {
        known_hosts,
        port: addr.port(),
        _dir: dir,
        _server: handle,
    }
}

fn options(port: u16, auth: AuthMethod) -> ConnectOptions {
    ConnectOptions {
        host: "127.0.0.1".to_string(),
        port,
        user: TEST_USER.to_string(),
        auth,
        connect_timeout_secs: 10,
        exec_timeout_secs: 30,
        proxy: None,
    }
}

async fn sftp_fixture_with_state(
    state: TestServerState,
) -> (Fixture, SshSession, SftpClient, tempfile::TempDir) {
    let sftp_dir = tempfile::tempdir().expect("SFTP 根目录");
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        sftp_root: Some(sftp_dir.path().to_path_buf()),
        ..state
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.to_string())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("连接必须成功");
    let channel = session
        .open_session_channel()
        .await
        .expect("打开 sftp 通道");
    let sftp = SftpClient::open(channel).await.expect("sftp 握手必须成功");
    (fx, session, sftp, sftp_dir)
}

async fn sftp_fixture() -> (Fixture, SshSession, SftpClient, tempfile::TempDir) {
    sftp_fixture_with_state(TestServerState::default()).await
}

async fn readonly_sftp_fixture() -> (Fixture, SshSession, SftpClient, tempfile::TempDir) {
    sftp_fixture_with_state(TestServerState {
        reject_sftp_setstat: true,
        ..Default::default()
    })
    .await
}

#[tokio::test]
async fn password_auth_and_exec_collects_stdout_and_exit_code() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.to_string())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("密码认证必须成功");
    let output = session.exec("uptime").await.expect("exec 必须成功");
    assert_eq!(String::from_utf8_lossy(&output.stdout), "echo:uptime\n");
    assert_eq!(output.exit_code, Some(0));
    session.disconnect().await;
    // TOFU：首次连接后 known_hosts 必须落盘
    assert_eq!(fx.known_hosts.lock().await.entries().len(), 1);
}

#[tokio::test]
async fn wrong_password_is_rejected_with_auth_failed_code() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        ..Default::default()
    })
    .await;
    let error = SshSession::connect(
        options(fx.port, AuthMethod::Password("wrong-password".into())),
        fx.known_hosts.clone(),
    )
    .await
    .expect_err("错误密码必须被拒绝");
    assert!(
        matches!(&error, VigilxError::Coded { code, .. } if *code == CODE_SSH_AUTH_FAILED),
        "unexpected error: {error}"
    );
}

#[tokio::test]
async fn sftp_subsystem_browses_and_mutates_files_in_chroot() {
    let dir = tempfile::tempdir().expect("临时目录");
    std::fs::write(dir.path().join("hello.txt"), b"hello sftp").expect("seed 文件");
    std::fs::create_dir(dir.path().join("seed-dir")).expect("seed 目录");
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        sftp_root: Some(dir.path().to_path_buf()),
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.to_string())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("密码认证必须成功");

    let channel = session
        .open_session_channel()
        .await
        .expect("打开 sftp 通道");
    let sftp = SftpClient::open(channel).await.expect("sftp 握手必须成功");

    let entries = sftp.read_dir("/").await.expect("读取根目录");
    let mut names = entries
        .iter()
        .map(|entry| entry.name.as_str())
        .collect::<Vec<_>>();
    names.sort_unstable();
    assert_eq!(names, vec!["hello.txt", "seed-dir"]);
    let seeded = entries
        .iter()
        .find(|entry| entry.name == "hello.txt")
        .expect("条目存在");
    assert_eq!(seeded.kind, vigilx_core::ssh::sftp::SftpEntryKind::File);
    assert_eq!(seeded.size, Some(10));

    sftp.mkdir("/made-by-test").await.expect("mkdir");
    sftp.rename("/hello.txt", "/made-by-test/renamed.txt")
        .await
        .expect("rename");
    sftp.remove_file("/made-by-test/renamed.txt")
        .await
        .expect("remove_file");
    sftp.remove_dir("/made-by-test").await.expect("remove_dir");

    let entries = sftp.read_dir("/").await.expect("再次读取根目录");
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].name, "seed-dir");

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_read_file_capped_bounds_content_without_trusting_stat() {
    let dir = tempfile::tempdir().expect("临时目录");
    let content = "0123456789abcdef".repeat(64);
    std::fs::write(dir.path().join("big.txt"), content.as_bytes()).expect("seed 文件");
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        sftp_root: Some(dir.path().to_path_buf()),
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.to_string())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("连接必须成功");
    let channel = session.open_session_channel().await.expect("打开通道");
    let sftp = SftpClient::open(channel).await.expect("sftp 握手");

    let (bytes, truncated) = sftp
        .read_file_capped("/big.txt", 10)
        .await
        .expect("限额读取必须成功");
    assert_eq!(bytes, b"0123456789");
    assert!(truncated);

    let (bytes, truncated) = sftp
        .read_file_capped("/big.txt", 1_048_576)
        .await
        .expect("足量限额读取必须成功");
    assert_eq!(bytes.len(), content.len());
    assert!(!truncated);

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_chunked_transfer_round_trip_with_progress_and_cancel() {
    let dir = tempfile::tempdir().expect("临时目录");
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        sftp_root: Some(dir.path().to_path_buf()),
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.to_string())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("连接必须成功");
    let channel = session
        .open_session_channel()
        .await
        .expect("打开 sftp 通道");
    let sftp = SftpClient::open(channel).await.expect("sftp 握手必须成功");

    let upload_dir = tempfile::tempdir().expect("本地上传目录");
    let source: Vec<u8> = (0..256 * 1024u32)
        .map(|index| (index % 251) as u8)
        .collect();
    let local_source = upload_dir.path().join("source.bin");
    std::fs::write(&local_source, &source).expect("写本地上传文件");

    let progress: std::sync::Mutex<Vec<(u64, Option<u64>)>> = std::sync::Mutex::new(Vec::new());
    let uploaded = sftp
        .upload_from_file(
            &local_source,
            "/uploaded.bin",
            &|done, total| {
                progress.lock().unwrap().push((done, total));
            },
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("上传必须成功");
    assert_eq!(uploaded, source.len() as u64);
    let remote_bytes = sftp.read_file("/uploaded.bin").await.expect("读远端");
    assert_eq!(remote_bytes, source);
    {
        let seen = progress.lock().unwrap();
        assert!(seen.len() >= 2, "必须有多块进度");
        assert_eq!(seen.last().expect("最后一块").0, source.len() as u64);
    }

    let download_dir = tempfile::tempdir().expect("本地下载目录");
    let local_target = download_dir.path().join("downloaded.bin");
    let downloaded = sftp
        .download_to_file(
            "/uploaded.bin",
            &local_target,
            &|_done, _total| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("下载必须成功");
    assert_eq!(downloaded, source.len() as u64);
    assert_eq!(std::fs::read(&local_target).expect("读下载文件"), source);

    let cancelled = std::sync::atomic::AtomicBool::new(true);
    let partial = download_dir.path().join("partial.bin");
    let error = sftp
        .download_to_file("/uploaded.bin", &partial, &|_, _| {}, &cancelled)
        .await
        .expect_err("取消必须中止");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    assert!(!partial.exists(), "取消后半成品必须清理");

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn public_key_auth_succeeds() {
    let mut rng = rand::rng();
    let key = russh::keys::PrivateKey::random(&mut rng, russh::keys::Algorithm::Ed25519)
        .expect("生成客户端密钥");
    let public_openssh = key.public_key().to_openssh().expect("公钥序列化");
    let key_dir = tempfile::tempdir().expect("临时目录");
    let private_path = {
        let path = key_dir.path().join("id_ed25519");
        std::fs::write(
            &path,
            key.to_openssh(russh::keys::ssh_key::LineEnding::LF)
                .expect("私钥序列化"),
        )
        .expect("写入私钥文件");
        path
    };
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![public_openssh],
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(
            fx.port,
            AuthMethod::PrivateKey {
                path: private_path,
                passphrase: None,
            },
        ),
        fx.known_hosts.clone(),
    )
    .await
    .expect("公钥认证必须成功");
    let output = session.exec("id -u").await.expect("exec 必须成功");
    assert_eq!(output.exit_code, Some(0));
    session.disconnect().await;
}

#[tokio::test]
async fn keyboard_interactive_auth_succeeds() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(
            fx.port,
            AuthMethod::KeyboardInteractive(TEST_PASSWORD.to_string()),
        ),
        fx.known_hosts.clone(),
    )
    .await
    .expect("keyboard-interactive 认证必须成功");
    session.disconnect().await;
}

#[tokio::test]
async fn keyboard_interactive_answers_password_only_for_the_first_prompt() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        keyboard_prompts: 2,
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(
            fx.port,
            AuthMethod::KeyboardInteractive(TEST_PASSWORD.to_string()),
        ),
        fx.known_hosts.clone(),
    )
    .await
    .expect("多 prompt 的 keyboard-interactive 必须只对首个 prompt 回密码");
    session.disconnect().await;
}

#[tokio::test]
async fn exec_times_out_as_a_whole_when_the_server_keeps_talking() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        trickle_exec: true,
        ..Default::default()
    })
    .await;
    let mut connect_options = options(fx.port, AuthMethod::Password(TEST_PASSWORD.into()));
    connect_options.exec_timeout_secs = 1;
    let mut session = SshSession::connect(connect_options, fx.known_hosts.clone())
        .await
        .expect("连接必须成功");
    let started = std::time::Instant::now();
    let error = tokio::time::timeout(Duration::from_secs(8), session.exec("trickle"))
        .await
        .expect("exec 必须在总超时内返回，而不是无限等待")
        .expect_err("持续输出的命令必须按总超时失败");
    assert!(
        matches!(&error, VigilxError::Coded { code, .. } if *code == CODE_SSH_TIMEOUT),
        "unexpected error: {error}"
    );
    assert!(
        started.elapsed() < Duration::from_secs(6),
        "exec 应在 ~1s 返回，实际 {:?}",
        started.elapsed()
    );
    session.disconnect().await;
}

#[tokio::test]
async fn connect_timeout_covers_authentication() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        hang_auth: true,
        ..Default::default()
    })
    .await;
    let mut connect_options = options(fx.port, AuthMethod::Password(TEST_PASSWORD.into()));
    connect_options.connect_timeout_secs = 1;
    let started = std::time::Instant::now();
    let error = tokio::time::timeout(
        Duration::from_secs(8),
        SshSession::connect(connect_options, fx.known_hosts.clone()),
    )
    .await
    .expect("connect 必须在超时内返回")
    .expect_err("认证挂起必须按连接总超时失败");
    assert!(
        matches!(&error, VigilxError::Coded { code, .. } if *code == CODE_SSH_TIMEOUT),
        "unexpected error: {error}"
    );
    assert!(
        started.elapsed() < Duration::from_secs(6),
        "认证超时应 ≈ connect_timeout_secs，实际 {:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn public_key_not_in_allowlist_is_rejected() {
    let mut rng = rand::rng();
    let client_key = russh::keys::PrivateKey::random(&mut rng, russh::keys::Algorithm::Ed25519)
        .expect("生成客户端密钥");
    let allowed_key = russh::keys::PrivateKey::random(&mut rng, russh::keys::Algorithm::Ed25519)
        .expect("生成白名单密钥");
    let allowed = allowed_key.public_key().to_openssh().expect("公钥序列化");
    let key_dir = tempfile::tempdir().expect("临时目录");
    let private_path = key_dir.path().join("id_ed25519");
    std::fs::write(
        &private_path,
        client_key
            .to_openssh(russh::keys::ssh_key::LineEnding::LF)
            .expect("私钥序列化"),
    )
    .expect("写入私钥文件");
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![allowed],
        ..Default::default()
    })
    .await;
    let error = SshSession::connect(
        options(
            fx.port,
            AuthMethod::PrivateKey {
                path: private_path,
                passphrase: None,
            },
        ),
        fx.known_hosts.clone(),
    )
    .await
    .expect_err("不在白名单里的公钥必须被拒绝");
    assert!(
        matches!(&error, VigilxError::Coded { code, .. } if *code == CODE_SSH_AUTH_FAILED),
        "unexpected error: {error}"
    );
}

#[tokio::test]
async fn exec_reports_nonzero_exit_and_stderr() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.into())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("连接必须成功");
    let output = session
        .exec("secret-stderr exit-7")
        .await
        .expect("exec 必须成功");
    assert_eq!(output.exit_code, Some(7));
    assert_eq!(
        String::from_utf8_lossy(&output.stderr),
        "warn: stderr line\n"
    );
    session.disconnect().await;
}

#[tokio::test]
async fn pty_shell_echoes_input() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.into())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("连接必须成功");
    let mut channel = session.open_pty(80, 24).await.expect("PTY 必须打开");
    let mut seen = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    // 先读 shell 就绪提示
    while !seen.windows(5).any(|w| w == b"ready") {
        let Some(msg) = tokio::time::timeout_at(deadline, channel.wait())
            .await
            .expect("等待 shell 提示超时")
        else {
            break;
        };
        if let ChannelMsg::Data { data } = msg {
            seen.extend(data.iter());
        }
    }
    channel.data(&b"echo vigilx\r"[..]).await.expect("写入 PTY");
    seen.clear();
    while !seen.windows(11).any(|w| w == b"echo vigilx") {
        let Some(msg) = tokio::time::timeout_at(deadline, channel.wait())
            .await
            .expect("等待回显超时")
        else {
            break;
        };
        if let ChannelMsg::Data { data } = msg {
            seen.extend(data.iter());
        }
    }
    assert!(
        seen.windows(11).any(|w| w == b"echo vigilx"),
        "PTY 必须回显输入，实际：{}",
        String::from_utf8_lossy(&seen)
    );
    let _ = channel.close().await;
    session.disconnect().await;
}

#[tokio::test]
async fn host_key_change_is_rejected() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        ..Default::default()
    })
    .await;
    let mut first = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.into())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("首次连接必须信任");
    first.disconnect().await;
    // 篡改已存密钥，模拟主机密钥变更
    {
        let mut hosts = fx.known_hosts.lock().await;
        hosts
            .replace("127.0.0.1", fx.port, "ssh-ed25519 TAMPERED")
            .expect("写入篡改后的 known_hosts");
    }
    let error = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.into())),
        fx.known_hosts.clone(),
    )
    .await
    .expect_err("密钥变更必须被拒绝");
    assert!(
        matches!(&error, VigilxError::Coded { code, .. } if *code == CODE_SSH_HOST_KEY_CHANGED),
        "unexpected error: {error}"
    );
    let presented = match &error {
        VigilxError::Coded { message, .. } => message
            .split("server presented ")
            .nth(1)
            .expect("presented key")
            .to_string(),
        _ => unreachable!(),
    };
    let mut accepted = SshSession::connect_with_acceptance(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.into())),
        fx.known_hosts.clone(),
        Some(presented),
    )
    .await
    .expect("明确接受新指纹后必须连接");
    accepted.disconnect().await;
}

/// PRD-M0-003 / 007 的回显基线（SSH/PTY 段）：回环进程内服务端，写 1 个标记 → 收到回显的往返耗时。
/// 用 `--nocapture` 运行可见 p50 / p95 / max；断言只守 PRD 预算（50ms），不追求纳秒级稳定。
#[tokio::test]
async fn pty_echo_round_trip_p95_stays_within_budget() {
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        ..Default::default()
    })
    .await;
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.into())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("连接必须成功");
    let mut channel = session.open_pty(80, 24).await.expect("PTY 必须打开");
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let mut seen: Vec<u8> = Vec::new();
    while !seen.windows(5).any(|w| w == b"ready") {
        let Some(msg) = tokio::time::timeout_at(deadline, channel.wait())
            .await
            .expect("等待 shell 提示超时")
        else {
            break;
        };
        if let ChannelMsg::Data { data } = msg {
            seen.extend(data.iter());
        }
    }

    let mut samples_ms = Vec::with_capacity(200);
    for round in 0..200u32 {
        channel
            .data(format!("{round:06}\r").as_bytes())
            .await
            .expect("写入 PTY");
        let started = std::time::Instant::now();
        let want = format!("{round:06}\r\n").into_bytes();
        let mut echoed: Vec<u8> = Vec::new();
        while !echoed.windows(want.len()).any(|window| window == want) {
            let Some(msg) = tokio::time::timeout_at(deadline, channel.wait())
                .await
                .expect("等待回显超时")
            else {
                break;
            };
            if let ChannelMsg::Data { data } = msg {
                echoed.extend(data.iter());
            }
        }
        samples_ms.push(started.elapsed().as_secs_f64() * 1000.0);
    }
    samples_ms.sort_by(f64::total_cmp);
    let pick = |quantile: usize| samples_ms[(samples_ms.len() - 1) * quantile / 100];
    eprintln!(
        "pty echo round-trip (loopback in-process server, n={}): p50={:.2}ms p95={:.2}ms max={:.2}ms",
        samples_ms.len(),
        pick(50),
        pick(95),
        samples_ms[samples_ms.len() - 1]
    );
    assert!(
        pick(95) <= 50.0,
        "PTY 回显往返 p95 {:.2}ms 超过 50ms 预算",
        pick(95)
    );
    let _ = channel.close().await;
    session.disconnect().await;
}

/// 远程编辑全链路：拉取指纹 → 远端被他人改动 → 回传检测冲突 → 强制覆盖成功。
#[tokio::test]
async fn remote_edit_detects_conflict_then_overwrites_with_force() {
    use vigilx_core::ssh::edit::{content_hash, remote_changed};
    use vigilx_core::ssh::sftp::SftpClient;

    let dir = tempfile::tempdir().expect("临时目录");
    let fx = fixture(TestServerState {
        user: TEST_USER.into(),
        password: TEST_PASSWORD.into(),
        allowed_public_keys: vec![],
        sftp_root: Some(dir.path().to_path_buf()),
        ..Default::default()
    })
    .await;
    std::fs::write(dir.path().join("config.yml"), b"port: 22\n").expect("seed 远端文件");
    let mut session = SshSession::connect(
        options(fx.port, AuthMethod::Password(TEST_PASSWORD.to_string())),
        fx.known_hosts.clone(),
    )
    .await
    .expect("连接必须成功");
    let channel = session
        .open_session_channel()
        .await
        .expect("打开 sftp 通道");
    let sftp = SftpClient::open(channel).await.expect("sftp 握手必须成功");

    // 拉取 + 指纹
    let pulled = sftp.read_file("/config.yml").await.expect("拉取");
    let original = content_hash(&pulled);

    // 本地编辑
    let local_edit = dir.path().join("local-edit.yml");
    std::fs::write(&local_edit, b"port: 2222\n").expect("本地编辑");

    // 远端被别人改了
    sftp.write_file("/config.yml", b"port: 2200\n")
        .await
        .expect("远端并发修改");
    let current = sftp.read_file("/config.yml").await.expect("读远端");
    assert!(remote_changed(&original, &current), "必须检测到冲突");

    // 模拟 force=false：冲突则不回传
    let edited = std::fs::read(&local_edit).expect("读本地编辑");
    if remote_changed(&original, &current) {
        // 不覆盖
    } else {
        sftp.write_file("/config.yml", &edited).await.expect("回传");
    }
    assert_eq!(
        sftp.read_file("/config.yml").await.expect("远端未被覆盖"),
        b"port: 2200\n"
    );

    // force=true：覆盖
    sftp.write_file("/config.yml", &edited)
        .await
        .expect("强制回传");
    assert_eq!(
        sftp.read_file("/config.yml").await.expect("远端已覆盖"),
        b"port: 2222\n"
    );
    assert!(!remote_changed(
        &content_hash(&edited),
        &sftp.read_file("/config.yml").await.expect("再次读取")
    ));

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_download_cancel_keeps_a_resumable_part_and_resume_completes() {
    let (_fx, mut session, sftp, _sftp_dir) = sftp_fixture().await;
    let source: Vec<u8> = (0..192 * 1024u32)
        .map(|index| (index % 239) as u8)
        .collect();
    sftp.write_file("/resume.bin", &source)
        .await
        .expect("写远端");

    let download_dir = tempfile::tempdir().expect("下载目录");
    let target = download_dir.path().join("resume.bin");
    let part = download_dir.path().join("resume.bin.vigilx-part");
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let chunks = std::sync::atomic::AtomicUsize::new(0);
    let error = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|_, _| {
                if chunks.fetch_add(1, std::sync::atomic::Ordering::Relaxed) == 0 {
                    cancelled.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            },
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    assert!(!target.exists(), "未完成前不能出现最终文件");
    assert!(part.exists(), "取消后必须保留可续传分片");

    let progress = std::sync::Mutex::<Vec<u64>>::default();
    let resumed = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|done, _| progress.lock().unwrap().push(done),
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("续传必须成功");
    assert_eq!(resumed, source.len() as u64);
    assert_eq!(std::fs::read(&target).expect("读最终文件"), source);
    assert!(!part.exists(), "完成后必须清理分片");
    assert!(!target
        .with_file_name("resume.bin.vigilx-meta.json")
        .exists());

    sftp.close().await.expect("close");
    session.disconnect().await;
    let seen = progress.lock().unwrap();
    assert!(!seen.is_empty(), "恢复下载必须有进度");
    assert!(seen[0] >= 64 * 1024, "恢复下载必须从分片偏移开始");
}

#[tokio::test]
async fn sftp_download_restarts_when_the_part_exceeds_the_source() {
    let (_fx, mut session, sftp, _sftp_dir) = sftp_fixture().await;
    let source: Vec<u8> = (0..64 * 1024u32).map(|index| (index % 211) as u8).collect();
    sftp.write_file("/resume.bin", &source)
        .await
        .expect("写远端");
    let download_dir = tempfile::tempdir().expect("下载目录");
    let target = download_dir.path().join("resume.bin");
    let part = download_dir.path().join("resume.bin.vigilx-part");
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let error = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|_, _| cancelled.store(true, std::sync::atomic::Ordering::Relaxed),
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    let mut oversized = source.clone();
    oversized.push(7);
    std::fs::write(&part, &oversized).expect("写超长分片");

    let restarted = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|_, _| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("超长分片必须重启");
    assert_eq!(restarted, source.len() as u64);
    assert_eq!(std::fs::read(&target).expect("读最终文件"), source);

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_download_restarts_when_the_sidecar_is_corrupt() {
    let (_fx, mut session, sftp, _sftp_dir) = sftp_fixture().await;
    let source: Vec<u8> = (0..64 * 1024u32).map(|index| (index % 173) as u8).collect();
    sftp.write_file("/resume.bin", &source)
        .await
        .expect("写远端");
    let download_dir = tempfile::tempdir().expect("下载目录");
    let target = download_dir.path().join("resume.bin");
    let part = download_dir.path().join("resume.bin.vigilx-part");
    let sidecar = download_dir.path().join("resume.bin.vigilx-meta.json");
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let error = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|_, _| cancelled.store(true, std::sync::atomic::Ordering::Relaxed),
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    std::fs::write(&sidecar, b"{broken").expect("写损坏 sidecar");

    let restarted = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|_, _| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("损坏 sidecar 必须重启");
    assert_eq!(restarted, source.len() as u64);
    assert_eq!(std::fs::read(&target).expect("读最终文件"), source);
    assert!(!part.exists());
    assert!(!sidecar.exists());

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_download_discards_a_part_when_the_remote_source_changes() {
    let (_fx, mut session, sftp, _sftp_dir) = sftp_fixture().await;
    let source: Vec<u8> = (0..192 * 1024u32)
        .map(|index| (index % 241) as u8)
        .collect();
    sftp.write_file("/resume.bin", &source)
        .await
        .expect("写远端");
    let download_dir = tempfile::tempdir().expect("下载目录");
    let target = download_dir.path().join("resume.bin");
    let part = download_dir.path().join("resume.bin.vigilx-part");
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let chunks = std::sync::atomic::AtomicUsize::new(0);
    let error = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|_, _| {
                if chunks.fetch_add(1, std::sync::atomic::Ordering::Relaxed) == 0 {
                    cancelled.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            },
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    assert!(part.exists(), "前置条件：必须已有分片");

    let changed: Vec<u8> = (0..96 * 1024u32).map(|index| (index % 197) as u8).collect();
    sftp.write_file("/resume.bin", &changed)
        .await
        .expect("修改远端");
    let restarted = sftp
        .download_to_file(
            "/resume.bin",
            &target,
            &|_, _| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("源变化后必须重新下载");
    assert_eq!(restarted, changed.len() as u64);
    assert_eq!(std::fs::read(&target).expect("读最终文件"), changed);
    assert!(!part.exists(), "源变化后旧分片必须清理");

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_upload_cancel_keeps_a_resumable_part_and_resume_completes() {
    let (_fx, mut session, sftp, _sftp_dir) = sftp_fixture().await;
    let upload_dir = tempfile::tempdir().expect("上传目录");
    let source_path = upload_dir.path().join("resume-source.bin");
    let source: Vec<u8> = (0..192 * 1024u32)
        .map(|index| (index % 223) as u8)
        .collect();
    std::fs::write(&source_path, &source).expect("写本地源");
    let remote_part = "/resume.bin.vigilx-part";

    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let chunks = std::sync::atomic::AtomicUsize::new(0);
    let error = sftp
        .upload_from_file(
            &source_path,
            "/resume.bin",
            &|_, _| {
                if chunks.fetch_add(1, std::sync::atomic::Ordering::Relaxed) == 0 {
                    cancelled.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            },
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    assert!(!sftp.try_exists("/resume.bin").await.expect("stat final"));
    assert!(sftp.try_exists(remote_part).await.expect("stat part"));
    sftp.set_remote_metadata(
        remote_part,
        FileAttributes {
            permissions: Some(0o444),
            ..Default::default()
        },
    )
    .await
    .expect("模拟发布失败留下的只读分片");

    let resumed = sftp
        .upload_from_file(
            &source_path,
            "/resume.bin",
            &|_, _| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("续传必须成功");
    assert_eq!(resumed, source.len() as u64);
    assert_eq!(
        sftp.read_file("/resume.bin").await.expect("读最终文件"),
        source
    );
    assert!(!sftp.try_exists(remote_part).await.expect("stat part"));

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_upload_restarts_when_the_sidecar_is_corrupt() {
    let (_fx, mut session, sftp, _sftp_dir) = sftp_fixture().await;
    let upload_dir = tempfile::tempdir().expect("上传目录");
    let source_path = upload_dir.path().join("resume-source.bin");
    let source: Vec<u8> = (0..64 * 1024u32).map(|index| (index % 181) as u8).collect();
    std::fs::write(&source_path, &source).expect("写本地源");
    let remote_part = "/resume.bin.vigilx-part";
    let remote_sidecar = "/resume.bin.vigilx-meta.json";
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let error = sftp
        .upload_from_file(
            &source_path,
            "/resume.bin",
            &|_, _| cancelled.store(true, std::sync::atomic::Ordering::Relaxed),
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    sftp.write_file(remote_sidecar, b"{broken")
        .await
        .expect("写损坏 sidecar");

    let restarted = sftp
        .upload_from_file(
            &source_path,
            "/resume.bin",
            &|_, _| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("损坏 sidecar 必须重启");
    assert_eq!(restarted, source.len() as u64);
    assert_eq!(
        sftp.read_file("/resume.bin").await.expect("读最终文件"),
        source
    );
    assert!(!sftp.try_exists(remote_part).await.expect("stat part"));
    assert!(!sftp.try_exists(remote_sidecar).await.expect("stat meta"));

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_upload_discards_a_part_when_the_local_source_changes() {
    let (_fx, mut session, sftp, _sftp_dir) = sftp_fixture().await;
    let upload_dir = tempfile::tempdir().expect("上传目录");
    let source_path = upload_dir.path().join("resume-source.bin");
    let source: Vec<u8> = (0..192 * 1024u32)
        .map(|index| (index % 227) as u8)
        .collect();
    std::fs::write(&source_path, &source).expect("写本地源");
    let remote_part = "/resume.bin.vigilx-part";
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let chunks = std::sync::atomic::AtomicUsize::new(0);
    let error = sftp
        .upload_from_file(
            &source_path,
            "/resume.bin",
            &|_, _| {
                if chunks.fetch_add(1, std::sync::atomic::Ordering::Relaxed) == 0 {
                    cancelled.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            },
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    assert!(sftp.try_exists(remote_part).await.expect("stat part"));

    let changed: Vec<u8> = (0..96 * 1024u32).map(|index| (index % 199) as u8).collect();
    std::fs::write(&source_path, &changed).expect("修改本地源");
    let restarted = sftp
        .upload_from_file(
            &source_path,
            "/resume.bin",
            &|_, _| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("源变化后必须重新上传");
    assert_eq!(restarted, changed.len() as u64);
    assert_eq!(
        sftp.read_file("/resume.bin").await.expect("读最终文件"),
        changed
    );
    assert!(!sftp.try_exists(remote_part).await.expect("stat part"));

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[tokio::test]
async fn sftp_upload_restarts_a_readonly_part_when_setstat_is_unsupported() {
    let (_fx, mut session, sftp, sftp_dir) = readonly_sftp_fixture().await;
    let upload_dir = tempfile::tempdir().expect("上传目录");
    let source_path = upload_dir.path().join("readonly-resume.bin");
    let source: Vec<u8> = (0..96 * 1024u32).map(|index| (index % 193) as u8).collect();
    std::fs::write(&source_path, &source).expect("写本地源");
    let cancelled = std::sync::atomic::AtomicBool::new(false);
    let error = sftp
        .upload_from_file(
            &source_path,
            "/readonly-resume.bin",
            &|_, _| cancelled.store(true, std::sync::atomic::Ordering::Relaxed),
            &cancelled,
        )
        .await
        .expect_err("第一次必须取消");
    assert_eq!(error.code(), vigilx_core::error::CODE_SFTP_CANCELLED);
    let part_disk = sftp_dir.path().join("readonly-resume.bin.vigilx-part");
    assert!(part_disk.exists(), "前置条件：必须已有分片");
    let mut permissions = std::fs::metadata(&part_disk)
        .expect("读分片元数据")
        .permissions();
    permissions.set_readonly(true);
    std::fs::set_permissions(&part_disk, permissions).expect("设置只读分片");

    let restarted = sftp
        .upload_from_file(
            &source_path,
            "/readonly-resume.bin",
            &|_, _| {},
            &std::sync::atomic::AtomicBool::new(false),
        )
        .await
        .expect("setstat 不可用时必须丢弃旧分片并重启");
    assert_eq!(restarted, source.len() as u64);
    assert_eq!(
        sftp.read_file("/readonly-resume.bin")
            .await
            .expect("读最终文件"),
        source
    );

    sftp.close().await.expect("close");
    session.disconnect().await;
}

#[cfg(unix)]
#[tokio::test]
async fn sftp_transfer_preserves_file_permissions() {
    use std::os::unix::fs::PermissionsExt;

    let (_fx, mut session, sftp, sftp_dir) = sftp_fixture().await;
    let remote_source = sftp_dir.path().join("permission-download.bin");
    std::fs::write(&remote_source, b"download permissions").expect("写远端源");
    std::fs::set_permissions(&remote_source, std::fs::Permissions::from_mode(0o640))
        .expect("设置远端权限");

    let download_dir = tempfile::tempdir().expect("下载目录");
    let download_target = download_dir.path().join("permission-download.bin");
    sftp.download_to_file(
        "/permission-download.bin",
        &download_target,
        &|_, _| {},
        &std::sync::atomic::AtomicBool::new(false),
    )
    .await
    .expect("下载必须成功");
    let downloaded_mode = std::fs::metadata(&download_target)
        .expect("下载文件")
        .permissions()
        .mode();
    assert_eq!(downloaded_mode & 0o777, 0o640);

    let upload_dir = tempfile::tempdir().expect("上传目录");
    let upload_source = upload_dir.path().join("permission-upload.bin");
    std::fs::write(&upload_source, b"upload permissions").expect("写本地源");
    std::fs::set_permissions(&upload_source, std::fs::Permissions::from_mode(0o640))
        .expect("设置本地权限");
    sftp.upload_from_file(
        &upload_source,
        "/permission-upload.bin",
        &|_, _| {},
        &std::sync::atomic::AtomicBool::new(false),
    )
    .await
    .expect("上传必须成功");
    let remote_metadata = sftp
        .file_metadata("/permission-upload.bin")
        .await
        .expect("读取远端权限");
    assert_eq!(
        remote_metadata.permissions.expect("远端必须携带权限") & 0o777,
        0o640
    );

    sftp.close().await.expect("close");
    session.disconnect().await;
}
