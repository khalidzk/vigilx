//! 流式对话 adapter（ADR-0007）：OpenAI Chat Completions SSE + Anthropic Messages SSE。
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use vigilx_core::error::{
    VigilxError, CODE_AI_AUTH_FAILED, CODE_AI_CONFIG_INVALID, CODE_AI_PROVIDER_UNREACHABLE,
    CODE_AI_TIMEOUT,
};

use super::provider::{validate_base_url, AiProtocol};
use super::tools::{provider_tools, tool_specs, ToolCall};

/// 对话消息（role: system/user/assistant/tool）；tool 角色回填工具结果。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    /// role=tool 时回答哪次调用。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    /// role=assistant 时请求的工具调用（回填下一轮上下文用）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<AssistantToolCall>>,
}

/// assistant 请求的一次工具调用（协议中立；序列化按协议展开）。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct AssistantToolCall {
    pub id: String,
    pub name: String,
    #[ts(type = "Record<string, unknown>")]
    pub arguments: serde_json::Value,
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

/// 工具调用事件载荷（ai://tool-call）；name 为供应商 wire 名，消费方经注册表归一。
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ToolCallEvent {
    pub request_id: String,
    pub call: ToolCall,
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
    tools: Option<&serde_json::Value>,
) -> serde_json::Value {
    match protocol {
        AiProtocol::Openai => {
            let mut body = serde_json::json!({
                "model": model,
                "stream": true,
                "messages": messages.iter().map(openai_message).collect::<Vec<_>>(),
            });
            if let Some(tools) = tools {
                body["tools"] = tools.clone();
            }
            body
        }
        AiProtocol::Anthropic => {
            let system: Vec<&str> = messages
                .iter()
                .filter(|message| message.role == "system")
                .map(|message| message.content.as_str())
                .collect();
            let mut body = serde_json::json!({
                "model": model,
                "stream": true,
                "max_tokens": max_tokens,
                "system": system.join("\n"),
                "messages": anthropic_messages(messages),
            });
            if let Some(tools) = tools {
                body["tools"] = tools.clone();
            }
            body
        }
    }
}

/// OpenAI 消息形状：tool → tool_call_id；assistant 请求工具 → tool_calls（arguments 为 JSON 字符串）。
fn openai_message(message: &ChatMessage) -> serde_json::Value {
    if message.role == "tool" {
        return serde_json::json!({
            "role": "tool",
            "tool_call_id": message.tool_call_id,
            "content": message.content,
        });
    }
    if let Some(calls) = &message.tool_calls {
        let tool_calls: Vec<serde_json::Value> = calls
            .iter()
            .map(|call| {
                serde_json::json!({
                    "id": call.id,
                    "type": "function",
                    "function": {
                        "name": call.name,
                        "arguments": call.arguments.to_string(),
                    },
                })
            })
            .collect();
        return serde_json::json!({
            "role": "assistant",
            "content": if message.content.is_empty() {
                serde_json::Value::Null
            } else {
                serde_json::json!(message.content)
            },
            "tool_calls": tool_calls,
        });
    }
    serde_json::json!({"role": message.role, "content": message.content})
}

/// Anthropic 消息形状：assistant 工具请求 → content blocks（text + tool_use）；
/// 连续 tool 结果合并为一条 user 消息的多个 tool_result block。
fn anthropic_messages(messages: &[ChatMessage]) -> Vec<serde_json::Value> {
    let mut out: Vec<serde_json::Value> = Vec::new();
    let mut pending: Vec<serde_json::Value> = Vec::new();
    for message in messages.iter().filter(|message| message.role != "system") {
        if message.role == "tool" {
            pending.push(serde_json::json!({
                "type": "tool_result",
                "tool_use_id": message.tool_call_id,
                "content": message.content,
            }));
            continue;
        }
        flush_tool_results(&mut out, &mut pending);
        if message.role == "assistant" {
            if let Some(calls) = &message.tool_calls {
                let mut blocks: Vec<serde_json::Value> = Vec::new();
                if !message.content.is_empty() {
                    blocks.push(serde_json::json!({"type": "text", "text": message.content}));
                }
                for call in calls {
                    blocks.push(serde_json::json!({
                        "type": "tool_use",
                        "id": call.id,
                        "name": call.name,
                        "input": call.arguments,
                    }));
                }
                out.push(serde_json::json!({"role": "assistant", "content": blocks}));
            } else {
                out.push(serde_json::json!({"role": "assistant", "content": message.content}));
            }
        } else {
            out.push(serde_json::json!({"role": "user", "content": message.content}));
        }
    }
    flush_tool_results(&mut out, &mut pending);
    out
}

fn flush_tool_results(out: &mut Vec<serde_json::Value>, pending: &mut Vec<serde_json::Value>) {
    if !pending.is_empty() {
        out.push(serde_json::json!({"role": "user", "content": std::mem::take(pending)}));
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

/// OpenAI 增量工具调用累积器（按 index 拼接 id / name / arguments 字符串）。
#[derive(Default)]
struct PartialToolCall {
    id: String,
    name: String,
    arguments: String,
}

fn apply_openai_tool_deltas(data: &str, accum: &mut BTreeMap<u64, PartialToolCall>) {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(data) else {
        return;
    };
    let Some(calls) = value
        .pointer("/choices/0/delta/tool_calls")
        .and_then(|calls| calls.as_array())
    else {
        return;
    };
    for call in calls {
        let index = call
            .get("index")
            .and_then(|index| index.as_u64())
            .unwrap_or(0);
        let entry = accum.entry(index).or_default();
        if let Some(id) = call.get("id").and_then(|id| id.as_str()) {
            entry.id.push_str(id);
        }
        if let Some(name) = call
            .pointer("/function/name")
            .and_then(|name| name.as_str())
        {
            entry.name.push_str(name);
        }
        if let Some(arguments) = call
            .pointer("/function/arguments")
            .and_then(|arguments| arguments.as_str())
        {
            entry.arguments.push_str(arguments);
        }
    }
}

/// 结束时产出累积的工具调用；arguments 非法 JSON → Null，交由 schema 校验拒绝（不静默吞）。
fn flush_openai_tool_calls(
    accum: &mut BTreeMap<u64, PartialToolCall>,
    on_tool_call: &mut impl FnMut(ToolCall),
) {
    for (_, partial) in std::mem::take(accum) {
        if partial.name.is_empty() {
            continue;
        }
        let arguments = serde_json::from_str(&partial.arguments).unwrap_or(serde_json::Value::Null);
        on_tool_call(ToolCall {
            id: partial.id,
            name: partial.name,
            arguments,
        });
    }
}

/// Anthropic 工具块累积器：content_block_start(tool_use) → input_json_delta → content_block_stop。
#[derive(Default)]
struct AnthropicToolBlock {
    id: String,
    name: String,
    json: String,
}

fn apply_anthropic_tool_event(
    event: &str,
    data: &str,
    blocks: &mut BTreeMap<u64, AnthropicToolBlock>,
    on_tool_call: &mut impl FnMut(ToolCall),
) {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(data) else {
        return;
    };
    match event.trim() {
        "content_block_start" => {
            let block = value.pointer("/content_block");
            if block
                .and_then(|block| block.get("type"))
                .and_then(|kind| kind.as_str())
                == Some("tool_use")
            {
                let index = value
                    .get("index")
                    .and_then(|index| index.as_u64())
                    .unwrap_or(0);
                blocks.insert(
                    index,
                    AnthropicToolBlock {
                        id: block
                            .and_then(|block| block.get("id"))
                            .and_then(|id| id.as_str())
                            .unwrap_or_default()
                            .to_string(),
                        name: block
                            .and_then(|block| block.get("name"))
                            .and_then(|name| name.as_str())
                            .unwrap_or_default()
                            .to_string(),
                        json: String::new(),
                    },
                );
            }
        }
        "content_block_delta" => {
            if value.pointer("/delta/type").and_then(|kind| kind.as_str())
                == Some("input_json_delta")
            {
                let index = value
                    .get("index")
                    .and_then(|index| index.as_u64())
                    .unwrap_or(0);
                if let Some(entry) = blocks.get_mut(&index) {
                    if let Some(partial) = value
                        .pointer("/delta/partial_json")
                        .and_then(|partial| partial.as_str())
                    {
                        entry.json.push_str(partial);
                    }
                }
            }
        }
        "content_block_stop" => {
            let index = value
                .get("index")
                .and_then(|index| index.as_u64())
                .unwrap_or(0);
            if let Some(block) = blocks.remove(&index) {
                let arguments =
                    serde_json::from_str(&block.json).unwrap_or(serde_json::Value::Null);
                on_tool_call(ToolCall {
                    id: block.id,
                    name: block.name,
                    arguments,
                });
            }
        }
        _ => {}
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
    mut on_tool_call: impl FnMut(ToolCall),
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
    let tools = provider_tools(protocol, &tool_specs());
    let body = build_chat_body(protocol, model, messages, 4096, Some(&tools));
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
    let mut openai_tools: BTreeMap<u64, PartialToolCall> = BTreeMap::new();
    let mut anthropic_tools: BTreeMap<u64, AnthropicToolBlock> = BTreeMap::new();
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
                match protocol {
                    AiProtocol::Openai => {
                        apply_openai_tool_deltas(data, &mut openai_tools);
                        if done {
                            flush_openai_tool_calls(&mut openai_tools, &mut on_tool_call);
                        }
                    }
                    AiProtocol::Anthropic => apply_anthropic_tool_event(
                        &current_event,
                        data,
                        &mut anthropic_tools,
                        &mut on_tool_call,
                    ),
                }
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
    if protocol == AiProtocol::Openai {
        flush_openai_tool_calls(&mut openai_tools, &mut on_tool_call);
    }
    on_chunk("", true);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        build_chat_body, chat_url, parse_anthropic_sse, parse_openai_sse_data, provider_tools,
        stream_chat, tool_specs, ChatMessage, ChatRequest,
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
                tool_call_id: None,
                tool_calls: None,
            },
            ChatMessage {
                role: "user".into(),
                content: "查看负载".into(),
                tool_call_id: None,
                tool_calls: None,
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
        let body = build_chat_body(AiProtocol::Openai, "gpt-4o", &messages(), 4096, None);
        assert_eq!(body["stream"], true);
        assert_eq!(body["messages"][0]["role"], "system");
        assert!(body.get("system").is_none());
    }

    #[test]
    fn anthropic_body_lifts_system_to_top_level_and_requires_max_tokens() {
        let body = build_chat_body(
            AiProtocol::Anthropic,
            "claude-sonnet-4",
            &messages(),
            4096,
            None,
        );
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
            |_| {},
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
            |_| {},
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
            |_| {},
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
            |_| {},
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
            |_| {},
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
            |_| {},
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
            |_| {},
        )
        .await
        .unwrap_err();
        handle.await.unwrap();
        assert_eq!(code(&error), CODE_AI_PROVIDER_UNREACHABLE);
        assert!(error.to_string().contains("overloaded"));
    }

    #[tokio::test]
    async fn openai_tool_call_deltas_accumulate_across_chunks() {
        let (base, handle) = serve_sse(
            "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"function\":{\"name\":\"host_facts_get\",\"arguments\":\"{\\\"session\"}}]}}]}\n\ndata: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"function\":{\"arguments\":\"Id\\\":\\\"ssh-1\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n",
        )
        .await;
        let mut calls: Vec<super::ToolCall> = Vec::new();
        stream_chat(
            AiProtocol::Openai,
            &base,
            "gpt-4o",
            "test-key-ph",
            &messages(),
            |_, _| {},
            |call| calls.push(call),
        )
        .await
        .unwrap();
        handle.await.unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].id, "call_1");
        assert_eq!(calls[0].name, "host_facts_get");
        assert_eq!(calls[0].arguments["sessionId"], "ssh-1");
    }

    #[tokio::test]
    async fn anthropic_tool_use_input_json_delta_accumulates() {
        let (base, handle) = serve_sse(
            "event: content_block_start\ndata: {\"index\":0,\"content_block\":{\"type\":\"tool_use\",\"id\":\"toolu_1\",\"name\":\"monitor_snapshot\"}}\n\nevent: content_block_delta\ndata: {\"index\":0,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"session\"}}\n\nevent: content_block_delta\ndata: {\"index\":0,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"Id\\\":\\\"ssh-1\\\"}\"}}\n\nevent: content_block_stop\ndata: {\"index\":0}\n\nevent: message_stop\ndata: {}\n\n",
        )
        .await;
        let mut calls: Vec<super::ToolCall> = Vec::new();
        stream_chat(
            AiProtocol::Anthropic,
            &base,
            "claude-sonnet-4",
            "test-key-ph",
            &messages(),
            |_, _| {},
            |call| calls.push(call),
        )
        .await
        .unwrap();
        handle.await.unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].id, "toolu_1");
        assert_eq!(calls[0].name, "monitor_snapshot");
        assert_eq!(calls[0].arguments["sessionId"], "ssh-1");
    }

    #[test]
    fn openai_body_serializes_tool_request_and_result_messages() {
        let history = vec![
            ChatMessage {
                role: "assistant".into(),
                content: String::new(),
                tool_call_id: None,
                tool_calls: Some(vec![super::AssistantToolCall {
                    id: "call_1".into(),
                    name: "host_facts_get".into(),
                    arguments: serde_json::json!({"sessionId": "ssh-1"}),
                }]),
            },
            ChatMessage {
                role: "tool".into(),
                content: "{\"osId\":\"debian\"}".into(),
                tool_call_id: Some("call_1".into()),
                tool_calls: None,
            },
        ];
        let body = build_chat_body(AiProtocol::Openai, "gpt-4o", &history, 4096, None);
        assert_eq!(body["messages"][0]["role"], "assistant");
        assert!(body["messages"][0]["content"].is_null());
        assert_eq!(body["messages"][0]["tool_calls"][0]["type"], "function");
        assert_eq!(
            body["messages"][0]["tool_calls"][0]["function"]["arguments"],
            "{\"sessionId\":\"ssh-1\"}"
        );
        assert_eq!(body["messages"][1]["role"], "tool");
        assert_eq!(body["messages"][1]["tool_call_id"], "call_1");
    }

    #[test]
    fn anthropic_body_groups_tool_results_and_expands_tool_use_blocks() {
        let history = vec![
            ChatMessage {
                role: "assistant".into(),
                content: "我来查".into(),
                tool_call_id: None,
                tool_calls: Some(vec![
                    super::AssistantToolCall {
                        id: "toolu_1".into(),
                        name: "host_facts_get".into(),
                        arguments: serde_json::json!({"sessionId": "ssh-1"}),
                    },
                    super::AssistantToolCall {
                        id: "toolu_2".into(),
                        name: "monitor_snapshot".into(),
                        arguments: serde_json::json!({"sessionId": "ssh-1"}),
                    },
                ]),
            },
            ChatMessage {
                role: "tool".into(),
                content: "facts".into(),
                tool_call_id: Some("toolu_1".into()),
                tool_calls: None,
            },
            ChatMessage {
                role: "tool".into(),
                content: "snapshot".into(),
                tool_call_id: Some("toolu_2".into()),
                tool_calls: None,
            },
        ];
        let body = build_chat_body(
            AiProtocol::Anthropic,
            "claude-sonnet-4",
            &history,
            4096,
            None,
        );
        let messages = body["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0]["content"][0]["type"], "text");
        assert_eq!(messages[0]["content"][1]["type"], "tool_use");
        assert_eq!(messages[0]["content"][1]["input"]["sessionId"], "ssh-1");
        assert_eq!(messages[1]["role"], "user");
        let results = messages[1]["content"].as_array().unwrap();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0]["type"], "tool_result");
        assert_eq!(results[0]["tool_use_id"], "toolu_1");
        assert_eq!(results[1]["tool_use_id"], "toolu_2");
    }

    #[test]
    fn build_chat_body_includes_tools_only_when_provided() {
        let tools = provider_tools(AiProtocol::Openai, &tool_specs());
        let with = build_chat_body(
            AiProtocol::Openai,
            "gpt-4o",
            &messages(),
            4096,
            Some(&tools),
        );
        assert_eq!(with["tools"][0]["function"]["name"], "host_facts_get");
        let without = build_chat_body(AiProtocol::Openai, "gpt-4o", &messages(), 4096, None);
        assert!(without.get("tools").is_none());
    }
}
