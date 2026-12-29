//! AI 供应商命令（ADR-0007）：密钥瞬态传入，不落盘、不进日志。
use tauri::{AppHandle, Emitter, State};
use vigilx_core::error::VigilxError;

use crate::ai::approval::{ApprovalGate, ApprovalLevel, ApprovalPermit, ApprovalTicket};
use crate::ai::chat::{stream_chat, ChatRequest, ChatStreamChunk, ToolCallEvent};
use crate::ai::provider::{list_models, AiProtocol};
use crate::ai::tools::{
    parse_tool_call, tail_command, tool_specs, truncate_output, ToolCall, ToolInvocation,
    ToolOutcome, ToolSpec, OUTPUT_CHAR_LIMIT,
};
use crate::diagnostics::Diagnostics;
use crate::ssh_sessions::SshSessions;
use vigilx_core::error::{CODE_AI_APPROVAL_REQUIRED, CODE_AI_TOOL_UI_SIDE, CODE_INTERNAL};

use super::facts::FactsCache;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApprovalDecisionInput {
    pub id: String,
    pub approved: bool,
    #[serde(default)]
    pub session_allowed: bool,
    pub confirmation: Option<String>,
}

/// 测试连接 = 拉模型列表；密钥仅作 header 瞬态使用（同 connect_ssh.secret 模式）。
#[tauri::command]
pub async fn ai_test_connection(
    diagnostics: State<'_, std::sync::Arc<Diagnostics>>,
    protocol: String,
    base_url: String,
    api_key: String,
) -> Result<Vec<String>, VigilxError> {
    let parsed = AiProtocol::parse(&protocol)?;
    let result = list_models(parsed, &base_url, &api_key).await;
    if let Err(error) = &result {
        // 只落稳定错误码，不落 baseUrl / 密钥（PRD-SET-005 同款边界）。
        let _ = diagnostics.log(
            "WARN",
            "ai",
            &format!("test connection failed code={}", error.code()),
        );
    }
    result
}

/// 流式对话：逐增量发 ai://stream 事件；密钥瞬态传入，不落盘。
#[tauri::command]
pub async fn ai_chat_stream(
    app: AppHandle,
    diagnostics: State<'_, std::sync::Arc<Diagnostics>>,
    request: ChatRequest,
) -> Result<(), VigilxError> {
    let parsed = AiProtocol::parse(&request.protocol)?;
    let request_id = request.request_id.clone();
    let tool_request_id = request.request_id.clone();
    let tool_app = app.clone();
    let result = stream_chat(
        parsed,
        &request.base_url,
        &request.model,
        &request.api_key,
        &request.messages,
        |delta, done| {
            let _ = app.emit(
                "ai://stream",
                ChatStreamChunk {
                    request_id: request_id.clone(),
                    delta: delta.to_string(),
                    done,
                },
            );
        },
        move |call| {
            let _ = tool_app.emit(
                "ai://tool-call",
                ToolCallEvent {
                    request_id: tool_request_id.clone(),
                    call,
                },
            );
        },
    )
    .await;
    if let Err(error) = &result {
        let _ = diagnostics.log(
            "WARN",
            "ai",
            &format!("chat stream failed code={}", error.code()),
        );
    }
    result
}

/// 工具注册表（SPEC-0006 §3.3）；UI 与供应商 tools 参数的单一事实来源。
#[tauri::command]
pub fn ai_tool_specs() -> Vec<ToolSpec> {
    tool_specs()
}

/// 创建审批记录（后端签发凭据）；pending 时前端展示审批卡。
#[tauri::command]
pub fn ai_approval_begin(
    gate: State<'_, ApprovalGate>,
    call: ToolCall,
    level: ApprovalLevel,
    hosts: Vec<String>,
) -> Result<ApprovalTicket, VigilxError> {
    gate.begin(call, level, hosts)
}

/// 创建计划级审批记录（一次审批覆盖整个矩阵计划，ADR-0008 §5）。
#[tauri::command]
pub fn ai_approval_begin_plan(
    gate: State<'_, ApprovalGate>,
    calls: Vec<ToolCall>,
    level: ApprovalLevel,
    hosts: Vec<String>,
) -> Result<ApprovalTicket, VigilxError> {
    gate.begin_plan(calls, level, hosts)
}

/// 记录审批决议并写审计；危险级必须输入唯一主机名。
#[tauri::command]
pub fn ai_approval_resolve(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    gate: State<'_, ApprovalGate>,
    decision: ApprovalDecisionInput,
) -> Result<(), VigilxError> {
    let decision = gate.resolve(
        &decision.id,
        decision.approved,
        decision.session_allowed,
        decision.confirmation.as_deref(),
    )?;
    crate::audit::record(
        &app,
        &sessions.audit,
        "ai_approval",
        // 审批是跨会话概念，hosts 列在 detail 中；sessionId 无对应值时留空。
        "",
        serde_json::json!({
            "approvalId": decision.id,
            "level": ApprovalGate::level_name(decision.level),
            "hosts": decision.hosts,
            "approved": decision.approved,
            "sessionAllowed": decision.session_allowed,
            "command": crate::audit::redact_command_for_audit(&decision.command.unwrap_or_default()),
        }),
    );
    Ok(())
}

/// 执行一次已校验的工具调用；审批类必须带后端签发且完全匹配的凭据。
#[tauri::command]
pub async fn ai_tool_execute(
    app: AppHandle,
    sessions: State<'_, SshSessions>,
    facts: State<'_, FactsCache>,
    gate: State<'_, ApprovalGate>,
    call: ToolCall,
    approval_id: Option<String>,
) -> Result<ToolOutcome, VigilxError> {
    let invocation = parse_tool_call(&call)?;
    let permit = gate.authorize(&call, approval_id.as_deref())?;
    run_tool(
        &call.id,
        &invocation,
        &sessions,
        &facts,
        Some(&app),
        Some(&permit),
    )
    .await
}

/// 工具执行核心；app=None 仅供单测（审计仍 append，失败置 unhealthy）。
pub async fn run_tool(
    call_id: &str,
    invocation: &ToolInvocation,
    sessions: &SshSessions,
    facts: &FactsCache,
    app: Option<&AppHandle>,
    permit: Option<&ApprovalPermit>,
) -> Result<ToolOutcome, VigilxError> {
    match invocation {
        ToolInvocation::ShellExec {
            session_id,
            command,
        } => {
            let permit = permit.ok_or_else(|| {
                VigilxError::coded(
                    CODE_AI_APPROVAL_REQUIRED,
                    "tool requires approval before execution",
                )
            })?;
            let session = sessions.registry.session(session_id).await?;
            let started = std::time::Instant::now();
            let exec_result = session.lock().await.exec(command).await;
            match exec_result {
                Ok(output) => {
                    audit(
                        sessions,
                        app,
                        "command_exec",
                        session_id,
                        with_approval(
                            crate::audit::exec_audit_detail(
                                command,
                                output.exit_code,
                                output.duration_ms,
                                None,
                            ),
                            &permit.id,
                        ),
                    );
                    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    if !stderr.is_empty() {
                        text.push_str("\n[stderr]\n");
                        text.push_str(&stderr);
                    }
                    let (output_text, truncated) = truncate_output(&text, OUTPUT_CHAR_LIMIT);
                    Ok(ToolOutcome {
                        call_id: call_id.to_string(),
                        output: output_text,
                        truncated,
                        exit_code: output.exit_code,
                        duration_ms: Some(output.duration_ms),
                    })
                }
                Err(error) => {
                    audit(
                        sessions,
                        app,
                        "command_exec",
                        session_id,
                        with_approval(
                            crate::audit::exec_audit_detail(
                                command,
                                None,
                                started.elapsed().as_millis() as u64,
                                Some(error.code()),
                            ),
                            &permit.id,
                        ),
                    );
                    Err(error)
                }
            }
        }
        ToolInvocation::SftpWrite {
            sftp_id,
            path,
            content,
        } => {
            let permit = permit.ok_or_else(|| {
                VigilxError::coded(
                    CODE_AI_APPROVAL_REQUIRED,
                    "tool requires approval before execution",
                )
            })?;
            let handle = sessions.registry.sftp(*sftp_id).await?;
            let write_result = handle.client.write_file(path, content.as_bytes()).await;
            match write_result {
                Ok(()) => {
                    audit(
                        sessions,
                        app,
                        "file_write",
                        &handle.session_id,
                        with_approval(
                            serde_json::json!({"path": path, "bytes": content.len(), "status": "ok"}),
                            &permit.id,
                        ),
                    );
                    Ok(ToolOutcome {
                        call_id: call_id.to_string(),
                        output: format!("{{\"written\":{}}}", content.len()),
                        truncated: false,
                        exit_code: None,
                        duration_ms: None,
                    })
                }
                Err(error) => {
                    audit(
                        sessions,
                        app,
                        "file_write",
                        &handle.session_id,
                        with_approval(
                            serde_json::json!({"path": path, "status": "error", "error": error.code()}),
                            &permit.id,
                        ),
                    );
                    Err(error)
                }
            }
        }
        ToolInvocation::ScreenRead { .. } | ToolInvocation::HostsSelect { .. } => Err(
            VigilxError::coded(CODE_AI_TOOL_UI_SIDE, "tool executes in the UI layer"),
        ),
        ToolInvocation::Snapshot { session_id } => {
            let snapshot = super::collect::collect_snapshot(&sessions.registry, session_id).await?;
            json_outcome(call_id, &snapshot)
        }
        ToolInvocation::Facts { session_id } => {
            let host_facts = match facts.get(session_id).await {
                Some(cached) => cached,
                None => super::facts::collect_facts(&sessions.registry, facts, session_id).await?,
            };
            json_outcome(call_id, &host_facts)
        }
        ToolInvocation::LogsTail {
            session_id,
            path,
            lines,
        } => {
            let command = tail_command(path, *lines);
            let session = sessions.registry.session(session_id).await?;
            let started = std::time::Instant::now();
            let exec_result = session.lock().await.exec(&command).await;
            match exec_result {
                Ok(output) => {
                    audit(
                        sessions,
                        app,
                        "command_exec",
                        session_id,
                        crate::audit::exec_audit_detail(
                            &command,
                            output.exit_code,
                            output.duration_ms,
                            None,
                        ),
                    );
                    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    if !stderr.is_empty() {
                        text.push_str("\n[stderr]\n");
                        text.push_str(&stderr);
                    }
                    let (output_text, truncated) = truncate_output(&text, OUTPUT_CHAR_LIMIT);
                    Ok(ToolOutcome {
                        call_id: call_id.to_string(),
                        output: output_text,
                        truncated,
                        exit_code: output.exit_code,
                        duration_ms: Some(output.duration_ms),
                    })
                }
                Err(error) => {
                    audit(
                        sessions,
                        app,
                        "command_exec",
                        session_id,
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
        ToolInvocation::SftpRead {
            sftp_id,
            path,
            max_bytes,
        } => {
            let handle = sessions.registry.sftp(*sftp_id).await?;
            let session_id = handle.session_id.clone();
            let read_result = handle.client.read_file_capped(path, *max_bytes).await;
            let (bytes, capped) = match read_result {
                Ok(parts) => parts,
                Err(error) => {
                    audit(
                        sessions,
                        app,
                        "file_read",
                        &session_id,
                        serde_json::json!({"path": path, "status": "error", "error": error.code()}),
                    );
                    return Err(error);
                }
            };
            audit(
                sessions,
                app,
                "file_read",
                &session_id,
                serde_json::json!({"path": path, "bytes": bytes.len(), "truncated": capped}),
            );
            let text = String::from_utf8_lossy(&bytes);
            let (output, char_truncated) = truncate_output(&text, OUTPUT_CHAR_LIMIT);
            Ok(ToolOutcome {
                call_id: call_id.to_string(),
                output,
                truncated: capped || char_truncated,
                exit_code: None,
                duration_ms: None,
            })
        }
    }
}

fn json_outcome(call_id: &str, value: &impl serde::Serialize) -> Result<ToolOutcome, VigilxError> {
    let text = serde_json::to_string(value).map_err(|error| {
        VigilxError::coded(CODE_INTERNAL, format!("tool result serialize: {error}"))
    })?;
    let (output, truncated) = truncate_output(&text, OUTPUT_CHAR_LIMIT);
    Ok(ToolOutcome {
        call_id: call_id.to_string(),
        output,
        truncated,
        exit_code: None,
        duration_ms: None,
    })
}

fn audit(
    sessions: &SshSessions,
    app: Option<&AppHandle>,
    action: &str,
    session_id: &str,
    detail: serde_json::Value,
) {
    match app {
        Some(app) => crate::audit::record(app, &sessions.audit, action, session_id, detail),
        None => {
            let _ = sessions.audit.append(action, session_id, &detail);
        }
    }
}

fn with_approval(mut detail: serde_json::Value, approval_id: &str) -> serde_json::Value {
    if let Some(object) = detail.as_object_mut() {
        object.insert(
            "approvalId".into(),
            serde_json::Value::String(approval_id.to_string()),
        );
    }
    detail
}

#[cfg(test)]
mod tests {
    use super::run_tool;
    use crate::ai::tools::ToolInvocation;
    use crate::commands::facts::FactsCache;
    use crate::ssh_sessions::SshSessions;
    use std::sync::Arc;
    use tokio::sync::Mutex;
    use vigilx_core::error::{
        CODE_AI_APPROVAL_REQUIRED, CODE_AI_TOOL_UI_SIDE, CODE_SFTP_NOT_CONNECTED,
        CODE_SSH_SESSION_NOT_FOUND,
    };
    use vigilx_core::ssh::known_hosts::KnownHosts;

    fn test_sessions(tag: &str) -> SshSessions {
        let dir = std::env::temp_dir().join(format!("vigilx-ai-test-{}-{tag}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let known_hosts_path = dir.join("known_hosts.json");
        let registry = crate::sessions::SessionRegistry::new(Arc::new(Mutex::new(
            KnownHosts::load(&known_hosts_path).unwrap(),
        )));
        let audit = Arc::new(crate::audit::AuditLogger::open(&dir.join("audit.jsonl")).unwrap());
        SshSessions {
            registry: Arc::new(registry),
            known_hosts_path,
            audit,
        }
    }

    #[tokio::test]
    async fn approval_tools_fail_closed_before_any_session_lookup() {
        let sessions = test_sessions("approval");
        let facts = FactsCache::default();
        for invocation in [
            ToolInvocation::ShellExec {
                session_id: "missing".into(),
                command: "uptime".into(),
            },
            ToolInvocation::SftpWrite {
                sftp_id: 99,
                path: "/tmp/x".into(),
                content: "x".into(),
            },
        ] {
            let error = run_tool("call-1", &invocation, &sessions, &facts, None, None)
                .await
                .unwrap_err();
            assert_eq!(error.code(), CODE_AI_APPROVAL_REQUIRED);
        }
    }

    #[tokio::test]
    async fn ui_side_tools_are_rejected_in_host_executor() {
        let sessions = test_sessions("ui-side");
        let facts = FactsCache::default();
        for invocation in [
            ToolInvocation::ScreenRead {
                session_id: "ssh-1".into(),
                lines: 200,
            },
            ToolInvocation::HostsSelect { query: None },
        ] {
            let error = run_tool("call-1", &invocation, &sessions, &facts, None, None)
                .await
                .unwrap_err();
            assert_eq!(error.code(), CODE_AI_TOOL_UI_SIDE);
        }
    }

    #[tokio::test]
    async fn snapshot_unknown_session_is_session_not_found() {
        let sessions = test_sessions("snapshot");
        let facts = FactsCache::default();
        let error = run_tool(
            "call-1",
            &ToolInvocation::Snapshot {
                session_id: "missing".into(),
            },
            &sessions,
            &facts,
            None,
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(error.code(), CODE_SSH_SESSION_NOT_FOUND);
    }

    #[tokio::test]
    async fn facts_cache_hit_returns_json_without_live_session() {
        let sessions = test_sessions("facts-hit");
        let facts = FactsCache::default();
        let parsed = vigilx_core::facts::parser::parse_facts_output(
            "kernel=k\narch=x86_64\nuptime=1\ncpu_cores=2\nmem_total=1024\n",
        )
        .unwrap();
        facts.insert("ssh-1".into(), parsed).await;
        let outcome = run_tool(
            "call-1",
            &ToolInvocation::Facts {
                session_id: "ssh-1".into(),
            },
            &sessions,
            &facts,
            None,
            None,
        )
        .await
        .unwrap();
        assert_eq!(outcome.call_id, "call-1");
        assert!(outcome.output.contains("\"osId\""), "{}", outcome.output);
        assert!(!outcome.truncated);
        assert_eq!(outcome.exit_code, None);
    }

    #[tokio::test]
    async fn logs_tail_unknown_session_is_session_not_found() {
        let sessions = test_sessions("logs-missing");
        let facts = FactsCache::default();
        let error = run_tool(
            "call-1",
            &ToolInvocation::LogsTail {
                session_id: "missing".into(),
                path: "/var/log/syslog".into(),
                lines: 200,
            },
            &sessions,
            &facts,
            None,
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(error.code(), CODE_SSH_SESSION_NOT_FOUND);
    }

    #[tokio::test]
    async fn sftp_read_unknown_handle_is_not_connected() {
        let sessions = test_sessions("sftp-missing");
        let facts = FactsCache::default();
        let error = run_tool(
            "call-1",
            &ToolInvocation::SftpRead {
                sftp_id: 99,
                path: "/etc/hostname".into(),
                max_bytes: 65_536,
            },
            &sessions,
            &facts,
            None,
            None,
        )
        .await
        .unwrap_err();
        assert_eq!(error.code(), CODE_SFTP_NOT_CONNECTED);
    }
}
