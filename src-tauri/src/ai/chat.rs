//! 流式对话 adapter（ADR-0007）：OpenAI Chat Completions SSE + Anthropic Messages SSE。
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use vigilx_core::error::{
    VigilxError, CODE_AI_AUTH_FAILED, CODE_AI_CONFIG_INVALID, CODE_AI_PROVIDER_UNREACHABLE,
    CODE_AI_TIMEOUT,
};

use super::provider::{validate_base_url, AiProtocol};

/// 对话消息（role: system/user/assistant）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

/// 一次流式对话请求（密钥瞬态，不落盘）。
#[derive(Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ChatRequest {
    pub request_id: String,
    pub protocol: String,
    pub base_url: String,
    pub model: String,
    pub api_key: String,
    pub messages: Vec<ChatMessage>,
}

/// Debug 不得输出密钥（ADR-0007 §3，同 ConnectOptions 先例）。
impl std::fmt::Debug for ChatRequest {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("ChatRequest")
            .field("request_id", &self.request_id)
            .field("protocol", &self.protocol)
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .field("api_key", &"<redacted>")
            .field("messages", &self.messages.len())
            .finish()
    }
}

/// 流式增量事件载荷（ai://stream）。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ChatStreamChunk {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
}

/// 构造请求 URL（纯函数）。
pub fn chat_url(protocol: AiProtocol, base_url: &str) -> String {
    let trimmed = base_url.trim_end_matches('/');
    match protocol {
        AiProtocol::Openai => format!("{trimmed}/chat/completions"),
        AiProtocol::Anthropic => format!("{trimmed}/v1/messages"),
    }
}

/// 构造请求体；Anthropic 把 system 消息提升到顶层 system 字段。
pub fn build_chat_body(
    protocol: AiProtocol,
    model: &str,
    messages: &[ChatMessage],
    max_tokens: u32,
) -> serde_json::Value {
    match protocol {
        AiProtocol::Openai => serde_json::json!({
            "model": model,
            "stream": true,
            "messages": messages,
        }),
        AiProtocol::Anthropic => {
            let system: Vec<&str> = messages
                .iter()
                .filter(|message| message.role == "system")
                .map(|message| message.content.as_str())
                .collect();
            let turns: Vec<&ChatMessage> = messages
                .iter()
                .filter(|message| message.role != "system")
                .collect();
            serde_json::json!({
                "model": model,
                "stream": true,
                "max_tokens": max_tokens,
                "system": system.join("\n"),
                "messages": turns,
            })
        }
    }
}

/// 解析一条 OpenAI SSE `data:` 行 → (增量文本, 是否结束)。
pub fn parse_openai_sse_data(data: &str) -> (String, bool) {
    let data = data.trim();
    if data == "[DONE]" {
        return (String::new(), true);
    }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(data) else {
        return (String::new(), false);
    };
    let delta = value
        .pointer("/choices/0/delta/content")
        .and_then(|content| content.as_str())
        .unwrap_or_default();
    let finish = value
        .pointer("/choices/0/finish_reason")
        .map(|reason| !reason.is_null())
        .unwrap_or(false);
    (delta.to_string(), finish)
}

/// OpenAI 流中途错误载荷（data: {"error":…}）→ 稳定错误，不冒充成功。
pub fn openai_stream_error(data: &str) -> Option<VigilxError> {
    let value = serde_json::from_str::<serde_json::Value>(data).ok()?;
    let error = value.get("error")?;
    let message = error
        .get("message")
        .and_then(|message| message.as_str())
        .unwrap_or("provider stream error");
    Some(VigilxError::coded(
        CODE_AI_PROVIDER_UNREACHABLE,
        message.to_string(),
    ))
}

/// 解析 Anthropic SSE：content_block_delta 取 text；message_stop 结束。
pub fn parse_anthropic_sse(event: &str, data: &str) -> (String, bool) {
    match event.trim() {
        "content_block_delta" => {
            let Ok(value) = serde_json::from_str::<serde_json::Value>(data) else {
                return (String::new(), false);
            };
            let text = value
                .pointer("/delta/text")
                .and_then(|text| text.as_str())
                .unwrap_or_default();
            (text.to_string(), false)
        }
        "message_stop" => (String::new(), true),
        _ => (String::new(), false),
    }
}

/// Anthropic `event: error`（如 overloaded_error）→ 稳定错误，不冒充成功。
pub fn anthropic_stream_error(event: &str, data: &str) -> Option<VigilxError> {
    if event.trim() != "error" {
        return None;
    }
    let message = serde_json::from_str::<serde_json::Value>(data)
        .ok()
        .and_then(|value| {
            value
                .pointer("/error/message")
                .and_then(|message| message.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "provider stream error".to_string());
    Some(VigilxError::coded(CODE_AI_PROVIDER_UNREACHABLE, message))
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

fn map_transport_error(error: &reqwest::Error, message: &str) -> VigilxError {
    if error.is_timeout() {
        VigilxError::coded(CODE_AI_TIMEOUT, "provider request timed out")
    } else {
        VigilxError::coded(CODE_AI_PROVIDER_UNREACHABLE, message.to_string())
    }
}

/// 流式对话：逐增量回调 on_delta；结束回调一次 done。密钥只作 header 瞬态使用。
pub async fn stream_chat(
    protocol: AiProtocol,
    base_url: &str,
    model: &str,
    api_key: &str,
    messages: &[ChatMessage],
    mut on_chunk: impl FnMut(&str, bool),
) -> Result<(), VigilxError> {
    validate_base_url(base_url)?;
    if api_key.trim().is_empty() {
        return Err(VigilxError::coded(
            CODE_AI_CONFIG_INVALID,
            "api key is empty",
        ));
    }
    if model.trim().is_empty() {
        return Err(VigilxError::coded(CODE_AI_CONFIG_INVALID, "model is empty"));
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| {
            VigilxError::coded(CODE_AI_PROVIDER_UNREACHABLE, "http client build failed")
        })?;
    let body = build_chat_body(protocol, model, messages, 4096);
    let request = client
        .post(chat_url(protocol, base_url))
        .header("content-type", "application/json")
        .header("accept", "text/event-stream")
        .json(&body);
    let request = match protocol {
        AiProtocol::Openai => request.bearer_auth(api_key),
        AiProtocol::Anthropic => request
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01"),
    };
    let mut response = request
        .send()
        .await
        .map_err(|error| map_transport_error(&error, "provider request failed"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(map_status(status.as_u16()));
    }

    // 按字节缓冲、按 b'\n' 切完整行再解码：多字节 UTF-8 被 TCP 分帧切开时不腐蚀中文。
    let mut buffer: Vec<u8> = Vec::new();
    let mut current_event = String::new();
    let mut finished = false;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| map_transport_error(&error, "stream interrupted"))?
    {
        buffer.extend_from_slice(&chunk);
        while let Some(newline) = buffer.iter().position(|byte| *byte == b'\n') {
            let line_bytes: Vec<u8> = buffer.drain(..=newline).collect();
            let line = String::from_utf8_lossy(&line_bytes);
            let line = line.trim_end_matches('\r').trim().to_string();
            if line.is_empty() {
                current_event.clear();
                continue;
            }
            if let Some(event) = line.strip_prefix("event:") {
                current_event = event.trim().to_string();
                continue;
            }
            if let Some(data) = line.strip_prefix("data:") {
                if let Some(error) = match protocol {
                    AiProtocol::Openai => openai_stream_error(data),
                    AiProtocol::Anthropic => anthropic_stream_error(&current_event, data),
                } {
                    return Err(error);
                }
                let (delta, done) = match protocol {
                    AiProtocol::Openai => parse_openai_sse_data(data),
                    AiProtocol::Anthropic => parse_anthropic_sse(&current_event, data),
                };
                if !delta.is_empty() {
                    on_chunk(&delta, false);
                }
                if done {
                    finished = true;
                }
            }
        }
        if finished {
            break;
        }
    }
    on_chunk("", true);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        build_chat_body, chat_url, parse_anthropic_sse, parse_openai_sse_data, stream_chat,
        ChatMessage, ChatRequest,
    };
    use crate::ai::provider::AiProtocol;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use vigilx_core::error::{
        VigilxError, CODE_AI_AUTH_FAILED, CODE_AI_CONFIG_INVALID, CODE_AI_PROVIDER_UNREACHABLE,
    };

    fn code(error: &VigilxError) -> &str {
        error.code()
    }

    fn messages() -> Vec<ChatMessage> {
        vec![
            ChatMessage {
                role: "system".into(),
                content: "你是运维助手".into(),
            },
            ChatMessage {
                role: "user".into(),
                content: "查看负载".into(),
            },
        ]
    }

    #[test]
    fn chat_request_debug_never_contains_api_key() {
        const KEY: &str = "dev-only-placeholder";
        let request = ChatRequest {
            request_id: "r1".into(),
            protocol: "openai".into(),
            base_url: "https://api.example.com/v1".into(),
            model: "gpt-4o".into(),
            api_key: KEY.into(),
            messages: messages(),
        };
        let rendered = format!("{request:?}");
        assert!(!rendered.contains(KEY), "debug leaked key: {rendered}");
        assert!(rendered.contains("<redacted>"));
        assert!(rendered.contains("r1"));
    }

    #[test]
    fn chat_url_matches_protocol_conventions() {
        assert_eq!(
            chat_url(AiProtocol::Openai, "https://api.example.com/v1/"),
            "https://api.example.com/v1/chat/completions"
        );
        assert_eq!(
            chat_url(AiProtocol::Anthropic, "https://api.anthropic.com"),
            "https://api.anthropic.com/v1/messages"
        );
    }

    #[test]
    fn openai_body_keeps_system_in_messages_and_streams() {
        let body = build_chat_body(AiProtocol::Openai, "gpt-4o", &messages(), 4096);
        assert_eq!(body["stream"], true);
        assert_eq!(body["messages"][0]["role"], "system");
        assert!(body.get("system").is_none());
    }

    #[test]
    fn anthropic_body_lifts_system_to_top_level_and_requires_max_tokens() {
        let body = build_chat_body(AiProtocol::Anthropic, "claude-sonnet-4", &messages(), 4096);
        assert_eq!(body["system"], "你是运维助手");
        assert_eq!(body["max_tokens"], 4096);
        assert_eq!(body["messages"].as_array().unwrap().len(), 1);
        assert_eq!(body["messages"][0]["role"], "user");
    }

    #[test]
    fn openai_sse_extracts_delta_and_done() {
        let (delta, done) =
            parse_openai_sse_data("{\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}");
        assert_eq!(delta, "你好");
        assert!(!done);
        let (delta, done) = parse_openai_sse_data("[DONE]");
        assert_eq!(delta, "");
        assert!(done);
        let (delta, done) =
            parse_openai_sse_data("{\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}");
        assert_eq!(delta, "");
        assert!(done);
        let (delta, done) = parse_openai_sse_data("not json");
        assert_eq!(delta, "");
        assert!(!done);
    }

    #[test]
    fn anthropic_sse_extracts_text_delta_and_message_stop() {
        let (delta, done) = parse_anthropic_sse(
            "content_block_delta",
            "{\"delta\":{\"type\":\"text_delta\",\"text\":\"负载\"}}",
        );
        assert_eq!(delta, "负载");
        assert!(!done);
        let (delta, done) = parse_anthropic_sse("message_stop", "{}");
        assert_eq!(delta, "");
        assert!(done);
        let (delta, done) = parse_anthropic_sse("message_start", "{}");
        assert_eq!(delta, "");
        assert!(!done);
    }

    async fn serve_sse(body: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = vec![0u8; 16384];
            let read = socket.read(&mut buffer).await.unwrap();
            let request = String::from_utf8_lossy(&buffer[..read]).to_string();
            let response = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
            socket.flush().await.unwrap();
            request
        });
        (format!("http://{addr}"), handle)
    }

    #[tokio::test]
    async fn openai_stream_emits_deltas_then_done_and_sends_bearer() {
        let (base, handle) = serve_sse(
            "data: {\"choices\":[{\"delta\":{\"content\":\"你\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"好\"}}]}\n\ndata: [DONE]\n\n",
        ).await;
        let mut chunks: Vec<(String, bool)> = Vec::new();
        stream_chat(
            AiProtocol::Openai,
            &base,
            "gpt-4o",
            "test-key-ph",
            &messages(),
            |delta, done| {
                chunks.push((delta.to_string(), done));
            },
        )
        .await
        .unwrap();
        let request = handle.await.unwrap();
        assert!(
            request.contains("POST /chat/completions"),
            "request line: {request}"
        );
        assert!(request
            .to_ascii_lowercase()
            .contains("authorization: bearer test-key-ph"));
        assert_eq!(
            chunks,
            vec![
                ("你".into(), false),
                ("好".into(), false),
                (String::new(), true)
            ]
        );
    }

    #[tokio::test]
    async fn anthropic_stream_emits_text_deltas_then_done_with_version_header() {
        let (base, handle) = serve_sse(
            "event: content_block_delta\ndata: {\"delta\":{\"type\":\"text_delta\",\"text\":\"负\"}}\n\nevent: content_block_delta\ndata: {\"delta\":{\"type\":\"text_delta\",\"text\":\"载\"}}\n\nevent: message_stop\ndata: {}\n\n",
        ).await;
        let mut chunks: Vec<(String, bool)> = Vec::new();
        stream_chat(
            AiProtocol::Anthropic,
            &base,
            "claude-sonnet-4",
            "test-key-ph",
            &messages(),
            |delta, done| {
                chunks.push((delta.to_string(), done));
            },
        )
        .await
        .unwrap();
        let request = handle.await.unwrap();
        assert!(
            request.contains("POST /v1/messages"),
            "request line: {request}"
        );
        assert!(request
            .to_ascii_lowercase()
            .contains("anthropic-version: 2023-06-01"));
        assert_eq!(
            chunks,
            vec![
                ("负".into(), false),
                ("载".into(), false),
                (String::new(), true)
            ]
        );
    }

    #[tokio::test]
    async fn unauthorized_stream_maps_to_auth_failed_without_leaking_key() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = vec![0u8; 16384];
            let _ = socket.read(&mut buffer).await.unwrap();
            socket
                .write_all(
                    b"HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
                )
                .await
                .unwrap();
        });
        let error = stream_chat(
            AiProtocol::Openai,
            &format!("http://{addr}"),
            "gpt-4o",
            "super-secret-key",
            &messages(),
            |_, _| {},
        )
        .await
        .unwrap_err();
        handle.await.unwrap();
        assert_eq!(code(&error), CODE_AI_AUTH_FAILED);
        assert!(!error.to_string().contains("super-secret-key"));
    }

    #[tokio::test]
    async fn empty_model_is_a_config_error_before_any_request() {
        let error = stream_chat(
            AiProtocol::Openai,
            "https://api.example.com",
            " ",
            "k",
            &messages(),
            |_, _| {},
        )
        .await
        .unwrap_err();
        assert_eq!(code(&error), CODE_AI_CONFIG_INVALID);
    }

    #[tokio::test]
    async fn utf8_multibyte_split_across_tcp_frames_is_not_corrupted() {
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"你好\"}}]}\n\ndata: [DONE]\n\n";
        let split = body.find('你').unwrap() + 1;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = vec![0u8; 16384];
            let _ = socket.read(&mut buffer).await.unwrap();
            let header = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            socket.write_all(header.as_bytes()).await.unwrap();
            socket.write_all(&body.as_bytes()[..split]).await.unwrap();
            socket.flush().await.unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(80)).await;
            socket.write_all(&body.as_bytes()[split..]).await.unwrap();
            socket.flush().await.unwrap();
        });
        let mut chunks: Vec<(String, bool)> = Vec::new();
        stream_chat(
            AiProtocol::Openai,
            &format!("http://{addr}"),
            "gpt-4o",
            "test-key-ph",
            &messages(),
            |delta, done| chunks.push((delta.to_string(), done)),
        )
        .await
        .unwrap();
        handle.await.unwrap();
        let text: String = chunks
            .iter()
            .filter(|(_, done)| !done)
            .map(|(delta, _)| delta.as_str())
            .collect();
        assert_eq!(text, "你好");
        assert!(!text.contains('\u{fffd}'));
        assert!(chunks.last().unwrap().1);
    }

    #[tokio::test]
    async fn openai_midstream_error_payload_returns_err_not_success() {
        let (base, handle) = serve_sse(
            "data: {\"choices\":[{\"delta\":{\"content\":\"部\"}}]}\n\ndata: {\"error\":{\"message\":\"rate limited\"}}\n\n",
        )
        .await;
        let error = stream_chat(
            AiProtocol::Openai,
            &base,
            "gpt-4o",
            "test-key-ph",
            &messages(),
            |_, _| {},
        )
        .await
        .unwrap_err();
        handle.await.unwrap();
        assert_eq!(code(&error), CODE_AI_PROVIDER_UNREACHABLE);
        assert!(error.to_string().contains("rate limited"));
    }

    #[tokio::test]
    async fn anthropic_midstream_error_event_returns_err_not_success() {
        let (base, handle) = serve_sse(
            "event: content_block_delta\ndata: {\"delta\":{\"type\":\"text_delta\",\"text\":\"部\"}}\n\nevent: error\ndata: {\"error\":{\"type\":\"overloaded_error\",\"message\":\"overloaded\"}}\n\n",
        )
        .await;
        let error = stream_chat(
            AiProtocol::Anthropic,
            &base,
            "claude-sonnet-4",
            "test-key-ph",
            &messages(),
            |_, _| {},
        )
        .await
        .unwrap_err();
        handle.await.unwrap();
        assert_eq!(code(&error), CODE_AI_PROVIDER_UNREACHABLE);
        assert!(error.to_string().contains("overloaded"));
    }
}
