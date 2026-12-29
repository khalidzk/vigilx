use vigilx_core::error::{
    VigilxError, CODE_AI_AUTH_FAILED, CODE_AI_CONFIG_INVALID, CODE_AI_PROVIDER_UNREACHABLE,
    CODE_AI_TIMEOUT,
};

/// 支持的协议（ADR-0007）；新协议 = spec 变更。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AiProtocol {
    Openai,
    Anthropic,
}

impl AiProtocol {
    pub fn parse(value: &str) -> Result<Self, VigilxError> {
        match value {
            "openai" => Ok(Self::Openai),
            "anthropic" => Ok(Self::Anthropic),
            other => Err(VigilxError::coded(
                CODE_AI_CONFIG_INVALID,
                format!("unknown ai protocol: {other}"),
            )),
        }
    }
}

/// baseUrl 校验：https 任意主机；http 仅回环（开发 / 本地网关）。
pub fn validate_base_url(base_url: &str) -> Result<(), VigilxError> {
    let url = reqwest::Url::parse(base_url)
        .map_err(|_| VigilxError::coded(CODE_AI_CONFIG_INVALID, "invalid base url"))?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(VigilxError::coded(
            CODE_AI_CONFIG_INVALID,
            "base url must not embed credentials",
        ));
    }
    match url.scheme() {
        "https" => Ok(()),
        "http" => {
            let host = url.host_str().unwrap_or_default();
            if host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "[::1]" {
                Ok(())
            } else {
                Err(VigilxError::coded(
                    CODE_AI_CONFIG_INVALID,
                    "http base url only allowed for loopback",
                ))
            }
        }
        _ => Err(VigilxError::coded(
            CODE_AI_CONFIG_INVALID,
            "base url must be http(s)",
        )),
    }
}

/// 模型列表端点（纯函数，便于单测）。
pub fn models_url(protocol: AiProtocol, base_url: &str) -> String {
    let trimmed = base_url.trim_end_matches('/');
    match protocol {
        AiProtocol::Openai => format!("{trimmed}/models"),
        AiProtocol::Anthropic => format!("{trimmed}/v1/models"),
    }
}

/// 解析模型列表响应；两协议都是 `{data:[{id}]}` 形态。
/// 缺 data 数组 = 解析错误；data 非空但无任何 id 同样报错，不伪造"0 个模型"的成功。
pub fn parse_models(body: &serde_json::Value) -> Result<Vec<String>, VigilxError> {
    let data = body
        .get("data")
        .and_then(|value| value.as_array())
        .ok_or_else(|| {
            VigilxError::coded(
                CODE_AI_PROVIDER_UNREACHABLE,
                "models response missing data array",
            )
        })?;
    let mut models = Vec::new();
    for entry in data {
        if let Some(id) = entry.get("id").and_then(|value| value.as_str()) {
            models.push(id.to_string());
        }
    }
    if !data.is_empty() && models.is_empty() {
        return Err(VigilxError::coded(
            CODE_AI_PROVIDER_UNREACHABLE,
            "models response entries missing ids",
        ));
    }
    Ok(models)
}

fn map_status(status: u16) -> VigilxError {
    if status == 401 || status == 403 {
        VigilxError::coded(
            CODE_AI_AUTH_FAILED,
            format!("provider rejected key (status {status})"),
        )
    } else {
        VigilxError::coded(
            CODE_AI_PROVIDER_UNREACHABLE,
            format!("provider status {status}"),
        )
    }
}

/// 拉取模型列表 = 测试连接。密钥只作 header 瞬态使用，不进错误串 / 日志。
pub async fn list_models(
    protocol: AiProtocol,
    base_url: &str,
    api_key: &str,
) -> Result<Vec<String>, VigilxError> {
    validate_base_url(base_url)?;
    if api_key.trim().is_empty() {
        return Err(VigilxError::coded(
            CODE_AI_CONFIG_INVALID,
            "api key is empty",
        ));
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        // 禁止重定向：x-api-key 不在 reqwest 的跨跳剥离清单，302 可把密钥带出 baseUrl 校验边界。
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| {
            VigilxError::coded(CODE_AI_PROVIDER_UNREACHABLE, "http client build failed")
        })?;
    let request = client.get(models_url(protocol, base_url));
    let request = match protocol {
        AiProtocol::Openai => request.bearer_auth(api_key),
        AiProtocol::Anthropic => request
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01"),
    };
    let response = request.send().await.map_err(|error| {
        if error.is_timeout() {
            VigilxError::coded(CODE_AI_TIMEOUT, "provider request timed out")
        } else {
            VigilxError::coded(CODE_AI_PROVIDER_UNREACHABLE, "provider request failed")
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(map_status(status.as_u16()));
    }
    let body: serde_json::Value = response.json().await.map_err(|_| {
        VigilxError::coded(CODE_AI_PROVIDER_UNREACHABLE, "models response is not json")
    })?;
    parse_models(&body)
}

#[cfg(test)]
mod tests {
    use super::{list_models, models_url, parse_models, validate_base_url, AiProtocol};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use vigilx_core::error::{
        VigilxError, CODE_AI_AUTH_FAILED, CODE_AI_CONFIG_INVALID, CODE_AI_PROVIDER_UNREACHABLE,
    };

    fn code(error: &VigilxError) -> &str {
        error.code()
    }

    #[test]
    fn protocol_parse_rejects_unknown_values() {
        assert_eq!(AiProtocol::parse("openai").unwrap(), AiProtocol::Openai);
        assert_eq!(
            AiProtocol::parse("anthropic").unwrap(),
            AiProtocol::Anthropic
        );
        assert_eq!(
            code(&AiProtocol::parse("gemini").unwrap_err()),
            CODE_AI_CONFIG_INVALID
        );
    }

    #[test]
    fn base_url_allows_https_anywhere_and_http_only_loopback() {
        assert!(validate_base_url("https://api.example.com/v1").is_ok());
        assert!(validate_base_url("http://127.0.0.1:8080/v1").is_ok());
        assert!(validate_base_url("http://localhost:11434").is_ok());
        assert_eq!(
            code(&validate_base_url("http://evil.example.com").unwrap_err()),
            CODE_AI_CONFIG_INVALID
        );
        assert_eq!(
            code(&validate_base_url("ftp://x").unwrap_err()),
            CODE_AI_CONFIG_INVALID
        );
        assert_eq!(
            code(&validate_base_url("not a url").unwrap_err()),
            CODE_AI_CONFIG_INVALID
        );
    }

    #[test]
    fn base_url_rejects_embedded_credentials() {
        assert_eq!(
            code(&validate_base_url("https://user:pass@api.example.com").unwrap_err()),
            CODE_AI_CONFIG_INVALID
        );
    }

    #[test]
    fn models_url_matches_protocol_conventions() {
        assert_eq!(
            models_url(AiProtocol::Openai, "https://api.example.com/v1/"),
            "https://api.example.com/v1/models"
        );
        assert_eq!(
            models_url(AiProtocol::Anthropic, "https://api.anthropic.com"),
            "https://api.anthropic.com/v1/models"
        );
    }

    #[test]
    fn parse_models_reads_ids_and_rejects_missing_data() {
        let body =
            serde_json::json!({"data": [{"id": "gpt-4o"}, {"id": "gpt-4o-mini"}, {"no_id": true}]});
        assert_eq!(parse_models(&body).unwrap(), vec!["gpt-4o", "gpt-4o-mini"]);
        let missing = serde_json::json!({"object": "list"});
        assert_eq!(
            code(&parse_models(&missing).unwrap_err()),
            CODE_AI_PROVIDER_UNREACHABLE
        );
    }

    #[test]
    fn parse_models_rejects_entries_without_any_id_instead_of_fake_success() {
        let body = serde_json::json!({"data": [{"no_id": true}, {"name": "x"}]});
        assert_eq!(
            code(&parse_models(&body).unwrap_err()),
            CODE_AI_PROVIDER_UNREACHABLE
        );
        let empty = serde_json::json!({"data": []});
        assert_eq!(parse_models(&empty).unwrap(), Vec::<String>::new());
    }

    /// 进程内 HTTP 服务：按脚本回一个响应并捕获请求头（不连真实供应商）。
    async fn serve_once(status: &str, body: &str) -> (String, tokio::task::JoinHandle<String>) {
        let response = format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            // 测试服务端在高并发下可能遇到对端先关连接（客户端超时 / RST）；
            // 这里不 panic，让客户端侧的错误码断言成为唯一判定依据。
            let Ok((mut socket, _)) = listener.accept().await else {
                return String::new();
            };
            let mut buffer = vec![0u8; 8192];
            let read = socket.read(&mut buffer).await.unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..read]).to_string();
            let _ = socket.write_all(response.as_bytes()).await;
            let _ = socket.flush().await;
            request
        });
        (format!("http://{addr}"), handle)
    }

    #[tokio::test]
    async fn openai_models_request_uses_bearer_auth_and_parses_ids() {
        let (base, handle) = serve_once(
            "200 OK",
            "{\"data\":[{\"id\":\"gpt-4o\"},{\"id\":\"gpt-4o-mini\"}]}",
        )
        .await;
        let models = list_models(AiProtocol::Openai, &base, "test-key-ph")
            .await
            .unwrap();
        let request = handle.await.unwrap();
        assert!(request.contains("GET /models"), "request line: {request}");
        assert!(request
            .to_ascii_lowercase()
            .contains("authorization: bearer test-key-ph"));
        assert_eq!(models, vec!["gpt-4o", "gpt-4o-mini"]);
    }

    #[tokio::test]
    async fn anthropic_models_request_uses_api_key_and_version_headers() {
        let (base, handle) =
            serve_once("200 OK", "{\"data\":[{\"id\":\"claude-sonnet-4\"}]}").await;
        let models = list_models(AiProtocol::Anthropic, &base, "test-key-ph")
            .await
            .unwrap();
        let request = handle.await.unwrap();
        assert!(
            request.contains("GET /v1/models"),
            "request line: {request}"
        );
        assert!(request
            .to_ascii_lowercase()
            .contains("x-api-key: test-key-ph"));
        assert!(request
            .to_ascii_lowercase()
            .contains("anthropic-version: 2023-06-01"));
        assert_eq!(models, vec!["claude-sonnet-4"]);
    }

    #[tokio::test]
    async fn unauthorized_maps_to_auth_failed_without_leaking_key() {
        let (base, handle) = serve_once("401 Unauthorized", "").await;
        let error = list_models(AiProtocol::Openai, &base, "super-secret-key")
            .await
            .unwrap_err();
        let _ = handle.await.unwrap();
        assert_eq!(code(&error), CODE_AI_AUTH_FAILED);
        assert!(!error.to_string().contains("super-secret-key"));
    }

    #[tokio::test]
    async fn empty_key_is_a_config_error_before_any_request() {
        let error = list_models(AiProtocol::Openai, "https://api.example.com", "  ")
            .await
            .unwrap_err();
        assert_eq!(code(&error), CODE_AI_CONFIG_INVALID);
    }

    #[tokio::test]
    async fn redirects_are_not_followed_and_the_key_never_leaves_the_base_url() {
        // 第二个监听器代表重定向目标：收到任何请求都意味着密钥出界。
        let evil = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let evil_addr = evil.local_addr().unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let redirect = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = vec![0u8; 8192];
            let _ = socket.read(&mut buffer).await.unwrap();
            let response = format!(
                "HTTP/1.1 302 Found\r\nlocation: http://{evil_addr}/steal\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            );
            socket.write_all(response.as_bytes()).await.unwrap();
            socket.flush().await.unwrap();
        });
        let error = list_models(
            AiProtocol::Anthropic,
            &format!("http://{addr}"),
            "redirect-secret-key",
        )
        .await
        .unwrap_err();
        redirect.await.unwrap();
        assert_eq!(code(&error), CODE_AI_PROVIDER_UNREACHABLE);
        let accepted =
            tokio::time::timeout(std::time::Duration::from_millis(200), evil.accept()).await;
        assert!(
            accepted.is_err(),
            "redirect target must not receive the key"
        );
    }
}
