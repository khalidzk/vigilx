//! SOCKS5 / HTTP CONNECT 代理握手（返回已连通目标地址的 TcpStream）。
//! 只实现无认证与用户名/密码（SOCKS5）/ Basic（HTTP）两种常见形态。

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::error::{VigilxError, CODE_SSH_CONNECT_FAILED};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyKind {
    Socks5,
    Http,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProxyConfig {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub password: Option<String>,
}

impl ProxyConfig {
    pub fn parse_kind(value: &str) -> Option<ProxyKind> {
        match value {
            "socks5" => Some(ProxyKind::Socks5),
            "http" => Some(ProxyKind::Http),
            _ => None,
        }
    }
}

fn proxy_error(context: &str, error: impl std::fmt::Display) -> VigilxError {
    VigilxError::coded(CODE_SSH_CONNECT_FAILED, format!("proxy {context}: {error}"))
}

/// 通过代理连接目标 host:port；返回的流已可直接用于 SSH 握手。
pub async fn connect_via_proxy(
    proxy: &ProxyConfig,
    target_host: &str,
    target_port: u16,
) -> Result<TcpStream, VigilxError> {
    let mut stream = TcpStream::connect((proxy.host.as_str(), proxy.port))
        .await
        .map_err(|error| proxy_error("connect", error))?;
    match proxy.kind {
        ProxyKind::Socks5 => socks5(&mut stream, proxy, target_host, target_port).await,
        ProxyKind::Http => http_connect(&mut stream, proxy, target_host, target_port).await,
    }?;
    Ok(stream)
}

async fn socks5(
    stream: &mut TcpStream,
    proxy: &ProxyConfig,
    target_host: &str,
    target_port: u16,
) -> Result<(), VigilxError> {
    let credentials = proxy.username.as_deref().zip(proxy.password.as_deref());
    let greeting: &[u8] = if credentials.is_some() {
        &[0x05, 0x02, 0x00, 0x02]
    } else {
        &[0x05, 0x01, 0x00]
    };
    stream
        .write_all(greeting)
        .await
        .map_err(|error| proxy_error("socks5 greeting", error))?;
    let mut reply = [0u8; 2];
    stream
        .read_exact(&mut reply)
        .await
        .map_err(|error| proxy_error("socks5 greeting reply", error))?;
    if reply[0] != 0x05 {
        return Err(proxy_error(
            "socks5",
            format!("unexpected version {}", reply[0]),
        ));
    }
    match (reply[1], credentials) {
        (0x00, _) => {}
        (0x02, Some((username, password))) => {
            let mut auth = vec![0x01, username.len() as u8];
            auth.extend_from_slice(username.as_bytes());
            auth.push(password.len() as u8);
            auth.extend_from_slice(password.as_bytes());
            stream
                .write_all(&auth)
                .await
                .map_err(|error| proxy_error("socks5 auth", error))?;
            let mut auth_reply = [0u8; 2];
            stream
                .read_exact(&mut auth_reply)
                .await
                .map_err(|error| proxy_error("socks5 auth reply", error))?;
            if auth_reply[1] != 0x00 {
                return Err(proxy_error("socks5", "authentication rejected"));
            }
        }
        (method, _) => {
            return Err(proxy_error(
                "socks5",
                format!("no acceptable auth method (0x{method:02x})"),
            ));
        }
    }

    let mut request = vec![0x05, 0x01, 0x00, 0x03, target_host.len() as u8];
    request.extend_from_slice(target_host.as_bytes());
    request.extend_from_slice(&target_port.to_be_bytes());
    stream
        .write_all(&request)
        .await
        .map_err(|error| proxy_error("socks5 connect", error))?;
    let mut header = [0u8; 4];
    stream
        .read_exact(&mut header)
        .await
        .map_err(|error| proxy_error("socks5 connect reply", error))?;
    if header[1] != 0x00 {
        return Err(proxy_error(
            "socks5",
            format!("connect rejected (status 0x{:02x})", header[1]),
        ));
    }
    match header[3] {
        0x01 => {
            let mut addr = [0u8; 6];
            stream
                .read_exact(&mut addr)
                .await
                .map_err(|error| proxy_error("socks5 connect reply addr", error))?;
        }
        0x03 => {
            let mut len = [0u8; 1];
            stream
                .read_exact(&mut len)
                .await
                .map_err(|error| proxy_error("socks5 connect reply addr", error))?;
            let mut addr = vec![0u8; len[0] as usize + 2];
            stream
                .read_exact(&mut addr)
                .await
                .map_err(|error| proxy_error("socks5 connect reply addr", error))?;
        }
        0x04 => {
            let mut addr = [0u8; 18];
            stream
                .read_exact(&mut addr)
                .await
                .map_err(|error| proxy_error("socks5 connect reply addr", error))?;
        }
        other => {
            return Err(proxy_error(
                "socks5",
                format!("unknown address type 0x{other:02x}"),
            ))
        }
    }
    Ok(())
}

async fn http_connect(
    stream: &mut TcpStream,
    proxy: &ProxyConfig,
    target_host: &str,
    target_port: u16,
) -> Result<(), VigilxError> {
    let mut request = format!(
        "CONNECT {target_host}:{target_port} HTTP/1.1\r\nHost: {target_host}:{target_port}\r\n"
    );
    if let Some((username, password)) = proxy.username.as_deref().zip(proxy.password.as_deref()) {
        let credentials = BASE64.encode(format!("{username}:{password}"));
        request.push_str(&format!("Proxy-Authorization: Basic {credentials}\r\n"));
    }
    request.push_str("\r\n");
    stream
        .write_all(request.as_bytes())
        .await
        .map_err(|error| proxy_error("http connect", error))?;
    let mut response = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        stream
            .read_exact(&mut byte)
            .await
            .map_err(|error| proxy_error("http connect reply", error))?;
        response.push(byte[0]);
        if response.ends_with(b"\r\n\r\n") {
            break;
        }
        if response.len() > 16 * 1024 {
            return Err(proxy_error("http", "reply headers too large"));
        }
    }
    let status_line = String::from_utf8_lossy(&response);
    let ok = status_line
        .lines()
        .next()
        .map(|line| line.contains(" 200"))
        .unwrap_or(false);
    if !ok {
        return Err(proxy_error("http", "non-200 CONNECT response"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{connect_via_proxy, ProxyConfig, ProxyKind};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn socks5_no_auth_handshake() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut greeting = [0u8; 3];
            socket.read_exact(&mut greeting).await.unwrap();
            assert_eq!(greeting, [0x05, 0x01, 0x00]);
            socket.write_all(&[0x05, 0x00]).await.unwrap();
            let mut header = [0u8; 4];
            socket.read_exact(&mut header).await.unwrap();
            assert_eq!(&header[..], &[0x05, 0x01, 0x00, 0x03]);
            let mut len = [0u8; 1];
            socket.read_exact(&mut len).await.unwrap();
            let mut addr_and_port = vec![0u8; len[0] as usize + 2];
            socket.read_exact(&mut addr_and_port).await.unwrap();
            socket
                .write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await
                .unwrap();
        });
        let stream = connect_via_proxy(
            &ProxyConfig {
                kind: ProxyKind::Socks5,
                host: "127.0.0.1".into(),
                port: proxy_port,
                username: None,
                password: None,
            },
            "example.com",
            22,
        )
        .await
        .unwrap();
        assert!(stream.peer_addr().is_ok());
        server.await.unwrap();
    }

    #[tokio::test]
    async fn http_connect_with_basic_auth() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let proxy_port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = Vec::new();
            let mut byte = [0u8; 1];
            loop {
                socket.read_exact(&mut byte).await.unwrap();
                buffer.push(byte[0]);
                if buffer.ends_with(b"\r\n\r\n") {
                    break;
                }
            }
            let request = String::from_utf8_lossy(&buffer);
            assert!(request.starts_with("CONNECT example.com:22 HTTP/1.1\r\n"));
            assert!(request.contains("Proxy-Authorization: Basic "));
            socket
                .write_all(b"HTTP/1.1 200 Connection established\r\n\r\n")
                .await
                .unwrap();
        });
        connect_via_proxy(
            &ProxyConfig {
                kind: ProxyKind::Http,
                host: "127.0.0.1".into(),
                port: proxy_port,
                username: Some("user".into()),
                password: Some("dev-only-placeholder".into()),
            },
            "example.com",
            22,
        )
        .await
        .unwrap();
        server.await.unwrap();
    }
}
