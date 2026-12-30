//! 结构化工具集（SPEC-0006 §3.3）：类型化注册表 + schema 校验；执行在 commands::ai。
//! 片段检索工具待片段库落地后注册（见 SPEC-0006 冲突裁决）。
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use vigilx_core::error::{VigilxError, CODE_AI_TOOL_ARGS_INVALID, CODE_AI_TOOL_UNKNOWN};

use super::provider::AiProtocol;

/// 工具风险级：只读直接执行；approval 必须审批（S4 接线前 fail closed）。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub enum ToolRisk {
    ReadOnly,
    Approval,
}

/// 工具规格（注册表条目）；parameters 为 JSON Schema。
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub risk: ToolRisk,
    #[ts(type = "Record<string, unknown>")]
    pub parameters: serde_json::Value,
}

/// AI 返回的一次工具调用；arguments 必须通过 schema 校验才执行。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    #[ts(type = "Record<string, unknown>")]
    pub arguments: serde_json::Value,
}

/// 工具执行结果；shell.exec 含退出码 / 耗时 / 截断标记。
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ToolOutcome {
    pub call_id: String,
    pub output: String,
    pub truncated: bool,
    #[ts(type = "number | null")]
    pub exit_code: Option<u32>,
    #[ts(type = "number | null")]
    pub duration_ms: Option<u64>,
}

/// 校验后的类型化调用；未注册工具 / 非法参数在 parse 阶段拒绝。
#[derive(Clone, Debug, PartialEq)]
pub enum ToolInvocation {
    Facts {
        session_id: String,
    },
    Snapshot {
        session_id: String,
    },
    LogsTail {
        session_id: String,
        path: String,
        lines: u32,
    },
    SftpRead {
        sftp_id: u64,
        path: String,
        max_bytes: u64,
    },
    ShellExec {
        session_id: String,
        command: String,
    },
    SftpWrite {
        sftp_id: u64,
        path: String,
        content: String,
    },
    ScreenRead {
        session_id: String,
        lines: u32,
    },
    HostsSelect {
        query: Option<String>,
    },
}

/// 输出截断上限（字符）；超出标记 truncated，不静默丢弃。
pub const OUTPUT_CHAR_LIMIT: usize = 16_000;

fn object_schema(properties: serde_json::Value, required: &[&str]) -> serde_json::Value {
    serde_json::json!({
        "type": "object",
        "properties": properties,
        "required": required,
        "additionalProperties": false,
    })
}

fn spec(name: &str, description: &str, risk: ToolRisk, parameters: serde_json::Value) -> ToolSpec {
    ToolSpec {
        name: name.to_string(),
        description: description.to_string(),
        risk,
        parameters,
    }
}

/// 核心工具注册表（SPEC-0006 §3.3 表）。
pub fn tool_specs() -> Vec<ToolSpec> {
    let session_id = serde_json::json!({"type": "string", "minLength": 1});
    let path = serde_json::json!({"type": "string", "minLength": 1});
    let lines = serde_json::json!({"type": "integer", "minimum": 1, "maximum": 2000});
    vec![
        spec(
            "host.facts.get",
            "Read cached host facts (OS, resources, ports, services) for an SSH session.",
            ToolRisk::ReadOnly,
            object_schema(serde_json::json!({"sessionId": session_id}), &["sessionId"]),
        ),
        spec(
            "monitor.snapshot",
            "Collect a fresh zero-agent monitor snapshot for an SSH session.",
            ToolRisk::ReadOnly,
            object_schema(serde_json::json!({"sessionId": session_id}), &["sessionId"]),
        ),
        spec(
            "terminal.screen.read",
            "Read the last N lines of a terminal screen buffer.",
            ToolRisk::ReadOnly,
            object_schema(
                serde_json::json!({"sessionId": session_id, "lines": lines}),
                &["sessionId"],
            ),
        ),
        spec(
            "logs.tail",
            "Tail a remote log file over SSH (read-only).",
            ToolRisk::ReadOnly,
            object_schema(
                serde_json::json!({"sessionId": session_id, "path": path, "lines": lines}),
                &["sessionId", "path"],
            ),
        ),
        spec(
            "shell.exec",
            "Execute a shell command on the remote host (requires approval).",
            ToolRisk::Approval,
            object_schema(
                serde_json::json!({
                    "sessionId": session_id,
                    "command": {"type": "string", "minLength": 1},
                }),
                &["sessionId", "command"],
            ),
        ),
        spec(
            "sftp.read",
            "Read a remote file over SFTP (read-only, size-capped).",
            ToolRisk::ReadOnly,
            object_schema(
                serde_json::json!({
                    "sftpId": {"type": "integer", "minimum": 0},
                    "path": path,
                    "maxBytes": {"type": "integer", "minimum": 1, "maximum": 1048576},
                }),
                &["sftpId", "path"],
            ),
        ),
        spec(
            "sftp.write",
            "Write a remote file over SFTP (requires approval).",
            ToolRisk::Approval,
            object_schema(
                serde_json::json!({
                    "sftpId": {"type": "integer", "minimum": 0},
                    "path": path,
                    "content": {"type": "string"},
                }),
                &["sftpId", "path", "content"],
            ),
        ),
        spec(
            "hosts.select",
            "Select target hosts from the saved host tree.",
            ToolRisk::ReadOnly,
            object_schema(serde_json::json!({"query": {"type": "string"}}), &[]),
        ),
    ]
}

/// 按协议包装为供应商 tools 参数（OpenAI function / Anthropic input_schema）。
pub fn provider_tools(protocol: AiProtocol, specs: &[ToolSpec]) -> serde_json::Value {
    let entries: Vec<serde_json::Value> = specs
        .iter()
        .map(|spec| match protocol {
            AiProtocol::Openai => serde_json::json!({
                "type": "function",
                "function": {
                    "name": wire_name(&spec.name),
                    "description": spec.description,
                    "parameters": spec.parameters,
                },
            }),
            AiProtocol::Anthropic => serde_json::json!({
                "name": wire_name(&spec.name),
                "description": spec.description,
                "input_schema": spec.parameters,
            }),
        })
        .collect();
    serde_json::Value::Array(entries)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FactsParams {
    session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SnapshotParams {
    session_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LogsTailParams {
    session_id: String,
    path: String,
    lines: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SftpReadParams {
    sftp_id: u64,
    path: String,
    max_bytes: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ShellExecParams {
    session_id: String,
    command: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SftpWriteParams {
    sftp_id: u64,
    path: String,
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ScreenReadParams {
    session_id: String,
    lines: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct HostsSelectParams {
    query: Option<String>,
}

fn args_invalid(message: impl Into<String>) -> VigilxError {
    VigilxError::coded(CODE_AI_TOOL_ARGS_INVALID, message)
}

fn parse_params<T: serde::de::DeserializeOwned>(
    arguments: &serde_json::Value,
) -> Result<T, VigilxError> {
    serde_json::from_value(arguments.clone()).map_err(|error| args_invalid(error.to_string()))
}

fn non_empty(value: &str, field: &str) -> Result<(), VigilxError> {
    if value.trim().is_empty() {
        return Err(args_invalid(format!("{field} is empty")));
    }
    Ok(())
}

fn bounded_lines(lines: Option<u32>) -> Result<u32, VigilxError> {
    match lines {
        None => Ok(200),
        Some(value) if (1..=2000).contains(&value) => Ok(value),
        Some(value) => Err(args_invalid(format!("lines out of range: {value}"))),
    }
}

fn bounded_max_bytes(max_bytes: Option<u64>) -> Result<u64, VigilxError> {
    match max_bytes {
        None => Ok(65_536),
        Some(value) if (1..=1_048_576).contains(&value) => Ok(value),
        Some(value) => Err(args_invalid(format!("maxBytes out of range: {value}"))),
    }
}

fn validate_tail_path(path: &str) -> Result<(), VigilxError> {
    non_empty(path, "path")?;
    if path.contains('\'') || path.chars().any(char::is_control) {
        return Err(args_invalid("path contains quote or control characters"));
    }
    Ok(())
}

/// schema + 语义校验；失败 = 稳定错误码，绝不执行。
pub fn parse_tool_call(call: &ToolCall) -> Result<ToolInvocation, VigilxError> {
    non_empty(&call.id, "tool call id")?;
    let logical = tool_specs()
        .into_iter()
        .map(|spec| spec.name)
        .find(|name| *name == call.name || wire_name(name) == call.name);
    match logical.as_deref() {
        Some("host.facts.get") => {
            let params: FactsParams = parse_params(&call.arguments)?;
            non_empty(&params.session_id, "sessionId")?;
            Ok(ToolInvocation::Facts {
                session_id: params.session_id,
            })
        }
        Some("monitor.snapshot") => {
            let params: SnapshotParams = parse_params(&call.arguments)?;
            non_empty(&params.session_id, "sessionId")?;
            Ok(ToolInvocation::Snapshot {
                session_id: params.session_id,
            })
        }
        Some("terminal.screen.read") => {
            let params: ScreenReadParams = parse_params(&call.arguments)?;
            non_empty(&params.session_id, "sessionId")?;
            Ok(ToolInvocation::ScreenRead {
                session_id: params.session_id,
                lines: bounded_lines(params.lines)?,
            })
        }
        Some("logs.tail") => {
            let params: LogsTailParams = parse_params(&call.arguments)?;
            non_empty(&params.session_id, "sessionId")?;
            validate_tail_path(&params.path)?;
            Ok(ToolInvocation::LogsTail {
                session_id: params.session_id,
                path: params.path,
                lines: bounded_lines(params.lines)?,
            })
        }
        Some("shell.exec") => {
            let params: ShellExecParams = parse_params(&call.arguments)?;
            non_empty(&params.session_id, "sessionId")?;
            non_empty(&params.command, "command")?;
            Ok(ToolInvocation::ShellExec {
                session_id: params.session_id,
                command: params.command,
            })
        }
        Some("sftp.read") => {
            let params: SftpReadParams = parse_params(&call.arguments)?;
            non_empty(&params.path, "path")?;
            Ok(ToolInvocation::SftpRead {
                sftp_id: params.sftp_id,
                path: params.path,
                max_bytes: bounded_max_bytes(params.max_bytes)?,
            })
        }
        Some("sftp.write") => {
            let params: SftpWriteParams = parse_params(&call.arguments)?;
            non_empty(&params.path, "path")?;
            Ok(ToolInvocation::SftpWrite {
                sftp_id: params.sftp_id,
                path: params.path,
                content: params.content,
            })
        }
        Some("hosts.select") => {
            let params: HostsSelectParams = parse_params(&call.arguments)?;
            Ok(ToolInvocation::HostsSelect {
                query: params.query,
            })
        }
        _ => Err(VigilxError::coded(
            CODE_AI_TOOL_UNKNOWN,
            format!("unknown tool: {}", call.name),
        )),
    }
}

/// 按字符截断（不切多字节边界）；返回 (文本, 是否截断)。
pub fn truncate_output(text: &str, max_chars: usize) -> (String, bool) {
    if text.chars().count() <= max_chars {
        return (text.to_string(), false);
    }
    let mut truncated: String = text.chars().take(max_chars).collect();
    truncated.push_str("…[truncated]");
    (truncated, true)
}

/// 构造 tail 命令；path 已在 parse 阶段拒绝单引号 / 控制字符。
pub fn tail_command(path: &str, lines: u32) -> String {
    format!("tail -n {lines} -- '{path}'")
}

/// 供应商 wire 名：两协议 function name 只允许 `[a-zA-Z0-9_-]`，点号逻辑名在边界映射。
pub fn wire_name(logical: &str) -> String {
    logical.replace('.', "_")
}

#[cfg(test)]
mod tests {
    use super::{
        parse_tool_call, provider_tools, tail_command, tool_specs, truncate_output, wire_name,
        ToolCall, ToolInvocation, ToolRisk, OUTPUT_CHAR_LIMIT,
    };
    use crate::ai::provider::AiProtocol;
    use vigilx_core::error::{CODE_AI_TOOL_ARGS_INVALID, CODE_AI_TOOL_UNKNOWN};

    fn call(name: &str, arguments: serde_json::Value) -> ToolCall {
        ToolCall {
            id: "call-1".into(),
            name: name.into(),
            arguments,
        }
    }

    #[test]
    fn registry_covers_spec_tools_with_risk_levels() {
        let specs = tool_specs();
        let names: Vec<&str> = specs.iter().map(|spec| spec.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "host.facts.get",
                "monitor.snapshot",
                "terminal.screen.read",
                "logs.tail",
                "shell.exec",
                "sftp.read",
                "sftp.write",
                "hosts.select",
            ]
        );
        for spec in &specs {
            let expected = if spec.name == "shell.exec" || spec.name == "sftp.write" {
                ToolRisk::Approval
            } else {
                ToolRisk::ReadOnly
            };
            assert_eq!(spec.risk, expected, "{}", spec.name);
            assert_eq!(spec.parameters["type"], "object");
            assert_eq!(spec.parameters["additionalProperties"], false);
        }
    }

    #[test]
    fn provider_tools_shapes_match_protocol_conventions() {
        let specs = tool_specs();
        let openai = provider_tools(AiProtocol::Openai, &specs);
        assert_eq!(openai[0]["type"], "function");
        assert_eq!(openai[0]["function"]["name"], "host_facts_get");
        assert!(openai[0]["function"]["parameters"]["properties"]["sessionId"].is_object());
        let anthropic = provider_tools(AiProtocol::Anthropic, &specs);
        assert_eq!(anthropic[0]["name"], "host_facts_get");
        assert!(anthropic[0]["input_schema"]["properties"]["sessionId"].is_object());
        assert!(anthropic[0].get("function").is_none());
    }

    #[test]
    fn provider_tool_names_match_api_pattern_and_are_unique() {
        let specs = tool_specs();
        for protocol in [AiProtocol::Openai, AiProtocol::Anthropic] {
            let mut seen = std::collections::HashSet::new();
            let tools = provider_tools(protocol, &specs);
            for tool in tools.as_array().unwrap() {
                let name = match protocol {
                    AiProtocol::Openai => tool["function"]["name"].as_str().unwrap(),
                    AiProtocol::Anthropic => tool["name"].as_str().unwrap(),
                };
                assert!(!name.is_empty() && name.len() <= 64, "{name}");
                assert!(
                    name.chars()
                        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-'),
                    "wire name violates API pattern: {name}"
                );
                assert!(seen.insert(name.to_string()), "duplicate wire name: {name}");
            }
        }
    }

    #[test]
    fn wire_names_round_trip_to_logical_invocations() {
        assert_eq!(wire_name("host.facts.get"), "host_facts_get");
        assert_eq!(
            parse_tool_call(&call(
                "host_facts_get",
                serde_json::json!({"sessionId": "ssh-1"})
            ))
            .unwrap(),
            ToolInvocation::Facts {
                session_id: "ssh-1".into()
            }
        );
        assert_eq!(
            parse_tool_call(&call(
                "monitor_snapshot",
                serde_json::json!({"sessionId": "ssh-1"})
            ))
            .unwrap(),
            ToolInvocation::Snapshot {
                session_id: "ssh-1".into()
            }
        );
        assert!(parse_tool_call(&call("no_such_tool", serde_json::json!({}))).is_err());
    }

    #[test]
    fn facts_call_parses_to_typed_invocation() {
        let invocation = parse_tool_call(&call(
            "host.facts.get",
            serde_json::json!({"sessionId": "ssh-1"}),
        ))
        .unwrap();
        assert_eq!(
            invocation,
            ToolInvocation::Facts {
                session_id: "ssh-1".into()
            }
        );
    }

    #[test]
    fn unknown_tool_is_rejected_before_execution() {
        let error = parse_tool_call(&call("rm.rf", serde_json::json!({}))).unwrap_err();
        assert_eq!(error.code(), CODE_AI_TOOL_UNKNOWN);
    }

    #[test]
    fn unknown_argument_field_is_rejected() {
        let error = parse_tool_call(&call(
            "host.facts.get",
            serde_json::json!({"sessionId": "ssh-1", "extra": true}),
        ))
        .unwrap_err();
        assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
    }

    #[test]
    fn missing_required_field_is_rejected() {
        let error = parse_tool_call(&call("host.facts.get", serde_json::json!({}))).unwrap_err();
        assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
    }

    #[test]
    fn empty_call_id_is_rejected() {
        let mut tool_call = call("monitor.snapshot", serde_json::json!({}));
        tool_call.id = " ".into();
        let error = parse_tool_call(&tool_call).unwrap_err();
        assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
    }

    #[test]
    fn snapshot_params_reject_unknown_fields() {
        let error = parse_tool_call(&call(
            "monitor.snapshot",
            serde_json::json!({"sessionId": "ssh-1", "extra": 1}),
        ))
        .unwrap_err();
        assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
        assert_eq!(
            parse_tool_call(&call(
                "monitor.snapshot",
                serde_json::json!({"sessionId": "ssh-1"})
            ))
            .unwrap(),
            ToolInvocation::Snapshot {
                session_id: "ssh-1".into()
            }
        );
        assert!(parse_tool_call(&call("monitor.snapshot", serde_json::json!({}))).is_err());
    }

    #[test]
    fn logs_tail_lines_default_and_bounds() {
        let invocation = parse_tool_call(&call(
            "logs.tail",
            serde_json::json!({"sessionId": "ssh-1", "path": "/var/log/syslog"}),
        ))
        .unwrap();
        assert_eq!(
            invocation,
            ToolInvocation::LogsTail {
                session_id: "ssh-1".into(),
                path: "/var/log/syslog".into(),
                lines: 200
            }
        );
        for lines in [0, 2001] {
            let error = parse_tool_call(&call(
                "logs.tail",
                serde_json::json!({"sessionId": "ssh-1", "path": "/var/log/syslog", "lines": lines}),
            ))
            .unwrap_err();
            assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
        }
    }

    #[test]
    fn logs_tail_path_with_quote_or_control_char_is_rejected() {
        for path in [
            "/var/log/a'b.log",
            "/var/log/a\nb.log",
            "/var/log/a\u{0}b.log",
        ] {
            let error = parse_tool_call(&call(
                "logs.tail",
                serde_json::json!({"sessionId": "ssh-1", "path": path}),
            ))
            .unwrap_err();
            assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
        }
    }

    #[test]
    fn sftp_read_max_bytes_defaults_and_bounds() {
        let invocation = parse_tool_call(&call(
            "sftp.read",
            serde_json::json!({"sftpId": 7, "path": "/etc/hostname"}),
        ))
        .unwrap();
        assert_eq!(
            invocation,
            ToolInvocation::SftpRead {
                sftp_id: 7,
                path: "/etc/hostname".into(),
                max_bytes: 65_536
            }
        );
        for max_bytes in [0, 1_048_577] {
            let error = parse_tool_call(&call(
                "sftp.read",
                serde_json::json!({"sftpId": 7, "path": "/etc/hostname", "maxBytes": max_bytes}),
            ))
            .unwrap_err();
            assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
        }
    }

    #[test]
    fn shell_exec_requires_nonempty_command() {
        let error = parse_tool_call(&call(
            "shell.exec",
            serde_json::json!({"sessionId": "ssh-1", "command": "  "}),
        ))
        .unwrap_err();
        assert_eq!(error.code(), CODE_AI_TOOL_ARGS_INVALID);
        assert_eq!(
            parse_tool_call(&call(
                "shell.exec",
                serde_json::json!({"sessionId": "ssh-1", "command": "uptime"})
            ))
            .unwrap(),
            ToolInvocation::ShellExec {
                session_id: "ssh-1".into(),
                command: "uptime".into()
            }
        );
    }

    #[test]
    fn screen_read_lines_bounds_and_hosts_select_query_optional() {
        assert_eq!(
            parse_tool_call(&call(
                "terminal.screen.read",
                serde_json::json!({"sessionId": "ssh-1"})
            ))
            .unwrap(),
            ToolInvocation::ScreenRead {
                session_id: "ssh-1".into(),
                lines: 200
            }
        );
        assert!(parse_tool_call(&call(
            "terminal.screen.read",
            serde_json::json!({"sessionId": "ssh-1", "lines": 0})
        ))
        .is_err());
        assert_eq!(
            parse_tool_call(&call("hosts.select", serde_json::json!({}))).unwrap(),
            ToolInvocation::HostsSelect { query: None }
        );
    }

    #[test]
    fn truncate_output_keeps_char_boundaries_and_marks_truncation() {
        let (text, truncated) = truncate_output("你好世界", 2);
        assert_eq!(text, "你好…[truncated]");
        assert!(truncated);
        let (text, truncated) = truncate_output("short", OUTPUT_CHAR_LIMIT);
        assert_eq!(text, "short");
        assert!(!truncated);
    }

    #[test]
    fn tail_command_quotes_path_and_limits_lines() {
        assert_eq!(
            tail_command("/var/log/syslog", 100),
            "tail -n 100 -- '/var/log/syslog'"
        );
    }
}
