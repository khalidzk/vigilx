//! AI 审批闸门（ADR-0008）：后端签发审批凭据，执行器只认完全匹配的已批准记录。
use std::collections::HashSet;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use ts_rs::TS;
use vigilx_core::error::{
    VigilxError, CODE_AI_APPROVAL_DENIED, CODE_AI_APPROVAL_INVALID, CODE_AI_APPROVAL_REQUIRED,
};

use super::tools::{parse_tool_call, tool_specs, ToolCall, ToolRisk};

pub const APPROVAL_TTL: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub enum ApprovalLevel {
    Readonly,
    Change,
    Dangerous,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub enum ApprovalStatus {
    Pending,
    Approved,
    Denied,
}

/// 后端签发的审批凭据；pending 时前端展示审批卡。
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/lib/ipc/bindings/")]
pub struct ApprovalTicket {
    pub id: String,
    pub level: ApprovalLevel,
    pub status: ApprovalStatus,
    pub hosts: Vec<String>,
    pub command: Option<String>,
}

/// 审批决议结果；携带审计所需字段（命令原文由调用方脱敏后再落盘）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedApproval {
    pub id: String,
    pub level: ApprovalLevel,
    pub hosts: Vec<String>,
    pub command: Option<String>,
    pub approved: bool,
    pub session_allowed: bool,
}

#[derive(Clone, Debug)]
struct ApprovalRecord {
    id: String,
    calls: Vec<ToolCall>,
    consumed: Vec<bool>,
    level: ApprovalLevel,
    hosts: Vec<String>,
    command: Option<String>,
    status: ApprovalStatus,
    created: Instant,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApprovalPermit {
    pub id: String,
    pub level: ApprovalLevel,
    pub hosts: Vec<String>,
    pub command: Option<String>,
}

pub struct ApprovalGate {
    records: std::sync::Mutex<Vec<ApprovalRecord>>,
    session_allowed: std::sync::Mutex<HashSet<(String, String, Vec<String>)>>,
    ttl: Duration,
}

impl Default for ApprovalGate {
    fn default() -> Self {
        Self::new(APPROVAL_TTL)
    }
}

impl ApprovalGate {
    /// 级别的稳定序列化名（审计用）。
    pub fn level_name(level: ApprovalLevel) -> &'static str {
        match level {
            ApprovalLevel::Readonly => "readonly",
            ApprovalLevel::Change => "change",
            ApprovalLevel::Dangerous => "dangerous",
        }
    }

    pub fn new(ttl: Duration) -> Self {
        Self {
            records: std::sync::Mutex::new(Vec::new()),
            session_allowed: std::sync::Mutex::new(HashSet::new()),
            ttl,
        }
    }

    /// 创建审批记录；会话内已允许的变更直接返回 approved 凭据。
    pub fn begin(
        &self,
        call: ToolCall,
        level: ApprovalLevel,
        hosts: Vec<String>,
    ) -> Result<ApprovalTicket, VigilxError> {
        self.begin_plan(vec![call], level, hosts)
    }

    /// 创建审批记录（单调用或计划级）；会话内已允许的变更直接返回 approved 凭据。
    pub fn begin_plan(
        &self,
        calls: Vec<ToolCall>,
        level: ApprovalLevel,
        hosts: Vec<String>,
    ) -> Result<ApprovalTicket, VigilxError> {
        self.evict_expired();
        if calls.is_empty() {
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_INVALID,
                "plan requires at least one tool call",
            ));
        }
        for call in &calls {
            parse_tool_call(call)?;
            if !tool_requires_approval(call) {
                return Err(VigilxError::coded(
                    CODE_AI_APPROVAL_INVALID,
                    "read-only tools do not use approval tickets",
                ));
            }
        }
        if level == ApprovalLevel::Readonly {
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_DENIED,
                "approval tool cannot be classified as readonly",
            ));
        }
        let command = command_of(calls.first().expect("checked non-empty above"));
        let scopes: Vec<_> = calls.iter().map(|call| scope_key(call, &hosts)).collect();
        if level != ApprovalLevel::Dangerous
            && scopes.iter().all(|scope| {
                self.session_allowed
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .contains(scope)
            })
        {
            let ticket = ApprovalTicket {
                id: new_id(),
                level,
                status: ApprovalStatus::Approved,
                hosts: hosts.clone(),
                command,
            };
            self.push_record(
                ticket.id.clone(),
                calls,
                level,
                hosts,
                ApprovalStatus::Approved,
            );
            return Ok(ticket);
        }
        if level == ApprovalLevel::Dangerous && hosts.len() != 1 {
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_DENIED,
                "dangerous approval requires exactly one host",
            ));
        }
        let ticket = ApprovalTicket {
            id: new_id(),
            level,
            status: ApprovalStatus::Pending,
            hosts: hosts.clone(),
            command,
        };
        self.push_record(
            ticket.id.clone(),
            calls,
            level,
            hosts,
            ApprovalStatus::Pending,
        );
        Ok(ticket)
    }

    /// 记录审批决议；危险级必须输入唯一主机名，且不允许会话放大。
    pub fn resolve(
        &self,
        id: &str,
        approved: bool,
        session_allowed: bool,
        confirmation: Option<&str>,
    ) -> Result<ResolvedApproval, VigilxError> {
        let mut records = self
            .records
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let record = records
            .iter_mut()
            .find(|record| record.id == id)
            .ok_or_else(|| VigilxError::coded(CODE_AI_APPROVAL_INVALID, "approval not found"))?;
        if record.created.elapsed() > self.ttl {
            record.status = ApprovalStatus::Denied;
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_INVALID,
                "approval expired",
            ));
        }
        if record.status != ApprovalStatus::Pending {
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_INVALID,
                "approval already resolved",
            ));
        }
        let approved = approved
            && !(record.level == ApprovalLevel::Dangerous
                && confirmation != record.hosts.first().map(String::as_str));
        let session_allowed =
            approved && session_allowed && record.level != ApprovalLevel::Dangerous;
        record.status = if approved {
            ApprovalStatus::Approved
        } else {
            ApprovalStatus::Denied
        };
        let resolved = ResolvedApproval {
            id: record.id.clone(),
            level: record.level,
            hosts: record.hosts.clone(),
            command: record.command.clone(),
            approved,
            session_allowed,
        };
        let scopes: Vec<_> = record
            .calls
            .iter()
            .map(|call| scope_key(call, &record.hosts))
            .collect();
        drop(records);
        if session_allowed {
            self.session_allowed
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .extend(scopes);
        }
        Ok(resolved)
    }

    /// 执行器调用：审批类工具必须带匹配且未过期的 approved 凭据。
    pub fn authorize(
        &self,
        call: &ToolCall,
        approval_id: Option<&str>,
    ) -> Result<ApprovalPermit, VigilxError> {
        let needs_approval = tool_requires_approval(call);
        if !needs_approval {
            return Ok(ApprovalPermit {
                id: String::new(),
                level: ApprovalLevel::Readonly,
                hosts: Vec::new(),
                command: None,
            });
        }
        let id = approval_id.ok_or_else(|| {
            VigilxError::coded(CODE_AI_APPROVAL_REQUIRED, "approval id is required")
        })?;
        let mut records = self
            .records
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let record = records
            .iter_mut()
            .find(|record| record.id == id)
            .ok_or_else(|| VigilxError::coded(CODE_AI_APPROVAL_INVALID, "approval not found"))?;
        if record.created.elapsed() > self.ttl {
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_INVALID,
                "approval expired",
            ));
        }
        if record.status != ApprovalStatus::Approved {
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_DENIED,
                "approval was not granted",
            ));
        }
        let call_index = record
            .calls
            .iter()
            .position(|planned| planned == call)
            .ok_or_else(|| {
                VigilxError::coded(
                    CODE_AI_APPROVAL_INVALID,
                    "approval does not match tool call",
                )
            })?;
        if record.consumed[call_index] {
            return Err(VigilxError::coded(
                CODE_AI_APPROVAL_DENIED,
                "this call has already been executed",
            ));
        }
        let permit = ApprovalPermit {
            id: record.id.clone(),
            level: record.level,
            hosts: record.hosts.clone(),
            command: record.command.clone(),
        };
        record.consumed[call_index] = true;
        Ok(permit)
    }

    /// 房管：丢弃过期记录，避免长会话里 sftp.write 正文无限堆积。
    fn evict_expired(&self) {
        let mut records = self
            .records
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        records.retain(|record| record.created.elapsed() <= self.ttl);
    }

    fn push_record(
        &self,
        id: String,
        calls: Vec<ToolCall>,
        level: ApprovalLevel,
        hosts: Vec<String>,
        status: ApprovalStatus,
    ) {
        let command = calls.first().and_then(command_of);
        let consumed = vec![false; calls.len()];
        self.records
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(ApprovalRecord {
                id,
                calls,
                consumed,
                level,
                hosts,
                command,
                status,
                created: Instant::now(),
            });
    }
}

fn tool_requires_approval(call: &ToolCall) -> bool {
    tool_specs()
        .iter()
        .find(|spec| spec.name == call.name || super::tools::wire_name(&spec.name) == call.name)
        .map(|spec| spec.risk == ToolRisk::Approval)
        .unwrap_or(true)
}

fn command_of(call: &ToolCall) -> Option<String> {
    call.arguments
        .get("command")
        .and_then(|value| value.as_str())
        .map(str::to_string)
}

fn scope_key(call: &ToolCall, hosts: &[String]) -> (String, String, Vec<String>) {
    let mut hosts = hosts.to_vec();
    hosts.sort();
    (call.name.clone(), call.arguments.to_string(), hosts)
}

fn new_id() -> String {
    format!(
        "{:x}{:x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or_default(),
        std::process::id()
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn shell(command: &str) -> ToolCall {
        ToolCall {
            id: "call-1".into(),
            name: "shell.exec".into(),
            arguments: json!({"sessionId": "ssh-1", "command": command}),
        }
    }

    #[test]
    fn approval_tool_requires_matching_approved_ticket() {
        let gate = ApprovalGate::new(Duration::from_secs(60));
        let call = shell("systemctl restart nginx");
        let error = gate.authorize(&call, None).unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_REQUIRED);
        let ticket = gate
            .begin(call.clone(), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        assert_eq!(ticket.status, ApprovalStatus::Pending);
        let decision = gate.resolve(&ticket.id, true, false, None).unwrap();
        assert!(decision.approved);
        let permit = gate.authorize(&call, Some(&ticket.id)).unwrap();
        assert_eq!(permit.level, ApprovalLevel::Change);
        assert_eq!(permit.hosts, vec!["web-1"]);
    }

    #[test]
    fn mismatched_call_and_denied_ticket_are_rejected() {
        let gate = ApprovalGate::new(Duration::from_secs(60));
        let ticket = gate
            .begin(shell("uptime"), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&ticket.id, true, false, None).unwrap();
        let error = gate
            .authorize(&shell("reboot"), Some(&ticket.id))
            .unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_INVALID);

        let denied = gate
            .begin(shell("uptime"), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&denied.id, false, false, None).unwrap();
        let error = gate
            .authorize(&shell("uptime"), Some(&denied.id))
            .unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_DENIED);
    }

    #[test]
    fn dangerous_requires_exact_hostname_and_never_session_allows() {
        let gate = ApprovalGate::new(Duration::from_secs(60));
        let call = shell("rm -rf /tmp/x");
        let ticket = gate
            .begin(call.clone(), ApprovalLevel::Dangerous, vec!["web-1".into()])
            .unwrap();
        let denied = gate.resolve(&ticket.id, true, true, Some("db-1")).unwrap();
        assert!(!denied.approved);
        assert!(!denied.session_allowed);

        let second = gate
            .begin(call.clone(), ApprovalLevel::Dangerous, vec!["web-1".into()])
            .unwrap();
        let approved = gate.resolve(&second.id, true, true, Some("web-1")).unwrap();
        assert!(approved.approved);
        assert!(!approved.session_allowed);
        let third = gate
            .begin(call, ApprovalLevel::Dangerous, vec!["web-1".into()])
            .unwrap();
        assert_eq!(third.status, ApprovalStatus::Pending);
    }

    #[test]
    fn session_allowance_is_scoped_to_call_and_hosts() {
        let gate = ApprovalGate::new(Duration::from_secs(60));
        let call = shell("systemctl restart nginx");
        let ticket = gate
            .begin(call.clone(), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&ticket.id, true, true, None).unwrap();
        let auto = gate
            .begin(call.clone(), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        assert_eq!(auto.status, ApprovalStatus::Approved);
        let other = gate
            .begin(call, ApprovalLevel::Change, vec!["web-2".into()])
            .unwrap();
        assert_eq!(other.status, ApprovalStatus::Pending);
    }

    #[test]
    fn readonly_tools_do_not_need_approval() {
        let gate = ApprovalGate::new(Duration::from_secs(60));
        let call = ToolCall {
            id: "call-1".into(),
            name: "host_facts_get".into(),
            arguments: json!({"sessionId": "ssh-1"}),
        };
        let permit = gate.authorize(&call, None).unwrap();
        assert_eq!(permit.level, ApprovalLevel::Readonly);
    }

    #[test]
    fn expired_approval_fails_closed_on_resolve() {
        let gate = ApprovalGate::new(Duration::ZERO);
        let ticket = gate
            .begin(shell("uptime"), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        let error = gate.resolve(&ticket.id, true, false, None).unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_INVALID);
    }

    #[test]
    fn approved_permit_is_single_use() {
        let gate = ApprovalGate::default();
        assert_eq!(gate.ttl, APPROVAL_TTL);
        let call = shell("uptime");
        let ticket = gate
            .begin(call.clone(), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&ticket.id, true, false, None).unwrap();
        assert!(gate.authorize(&call, Some(&ticket.id)).is_ok());
        let error = gate.authorize(&call, Some(&ticket.id)).unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_DENIED);
    }

    #[test]
    fn dangerous_with_zero_or_many_hosts_is_rejected_at_begin() {
        let gate = ApprovalGate::default();
        for hosts in [vec![], vec!["web-1".to_string(), "web-2".to_string()]] {
            let error = gate
                .begin(shell("reboot"), ApprovalLevel::Dangerous, hosts)
                .unwrap_err();
            assert_eq!(error.code(), CODE_AI_APPROVAL_DENIED);
        }
    }

    #[test]
    fn resolved_ticket_cannot_be_resolved_twice() {
        let gate = ApprovalGate::default();
        let ticket = gate
            .begin(shell("uptime"), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&ticket.id, true, false, None).unwrap();
        let error = gate.resolve(&ticket.id, false, false, None).unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_INVALID);
    }

    #[test]
    fn default_gate_has_nonzero_ttl() {
        assert!(ApprovalGate::default().ttl > Duration::ZERO);
    }

    #[test]
    fn readonly_level_cannot_smuggle_an_approval_tool() {
        let gate = ApprovalGate::default();
        let error = gate
            .begin(
                shell("reboot"),
                ApprovalLevel::Readonly,
                vec!["web-1".into()],
            )
            .unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_DENIED);
    }

    #[test]
    fn readonly_tool_rejects_approval_tickets() {
        let gate = ApprovalGate::default();
        let call = ToolCall {
            id: "call-1".into(),
            name: "host_facts_get".into(),
            arguments: json!({"sessionId": "ssh-1"}),
        };
        let error = gate
            .begin(call, ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_INVALID);
    }

    #[test]
    fn authorize_rejects_expired_and_next_begin_evicts_it() {
        let gate = ApprovalGate::new(Duration::from_secs(60));
        let call = shell("uptime");
        let ticket = gate
            .begin(call.clone(), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&ticket.id, true, false, None).unwrap();
        {
            let mut records = gate.records.lock().unwrap();
            records
                .iter_mut()
                .find(|record| record.id == ticket.id)
                .unwrap()
                .created = Instant::now() - Duration::from_secs(120);
        }
        let error = gate.authorize(&call, Some(&ticket.id)).unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_INVALID);
        gate.begin(shell("uptime"), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        let records = gate.records.lock().unwrap();
        assert!(
            records.iter().all(|record| record.id != ticket.id),
            "expired record should have been evicted",
        );
    }

    #[test]
    fn plan_ticket_covers_all_calls_with_independent_consumption() {
        let gate = ApprovalGate::default();
        let call_1 = ToolCall {
            id: "c1".into(),
            name: "shell.exec".into(),
            arguments: json!({"sessionId": "ssh-1", "command": "uptime"}),
        };
        let call_2 = ToolCall {
            id: "c2".into(),
            name: "shell.exec".into(),
            arguments: json!({"sessionId": "ssh-2", "command": "uptime"}),
        };
        let ticket = gate
            .begin_plan(
                vec![call_1.clone(), call_2.clone()],
                ApprovalLevel::Change,
                vec!["web-1".into(), "web-2".into()],
            )
            .unwrap();
        assert_eq!(ticket.status, ApprovalStatus::Pending);
        gate.resolve(&ticket.id, true, false, None).unwrap();
        assert!(gate.authorize(&call_1, Some(&ticket.id)).is_ok());
        assert!(gate.authorize(&call_2, Some(&ticket.id)).is_ok());
        let error = gate.authorize(&call_1, Some(&ticket.id)).unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_DENIED);
    }

    #[test]
    fn plan_ticket_rejects_call_outside_plan() {
        let gate = ApprovalGate::default();
        let call_1 = ToolCall {
            id: "c1".into(),
            name: "shell.exec".into(),
            arguments: json!({"sessionId": "ssh-1", "command": "uptime"}),
        };
        let outsider = shell("reboot");
        let ticket = gate
            .begin_plan(vec![call_1], ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&ticket.id, true, false, None).unwrap();
        let error = gate.authorize(&outsider, Some(&ticket.id)).unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_INVALID);
    }

    #[test]
    fn plan_dangerous_with_multiple_hosts_is_rejected() {
        let gate = ApprovalGate::default();
        let call = shell("rm -rf /tmp/x");
        let error = gate
            .begin_plan(
                vec![call],
                ApprovalLevel::Dangerous,
                vec!["web-1".into(), "web-2".into()],
            )
            .unwrap_err();
        assert_eq!(error.code(), CODE_AI_APPROVAL_DENIED);
    }

    #[test]
    fn plan_change_session_allowed_auto_approves_when_all_scopes_match() {
        let gate = ApprovalGate::default();
        let call_1 = ToolCall {
            id: "c1".into(),
            name: "shell.exec".into(),
            arguments: json!({"sessionId": "ssh-1", "command": "uptime"}),
        };
        let call_2 = ToolCall {
            id: "c2".into(),
            name: "shell.exec".into(),
            arguments: json!({"sessionId": "ssh-2", "command": "uptime"}),
        };
        // 先对单调用做会话允许
        let single = gate
            .begin(call_1.clone(), ApprovalLevel::Change, vec!["web-1".into()])
            .unwrap();
        gate.resolve(&single.id, true, true, None).unwrap();
        // call_1 自动放行；call_2 仍是 pending（scope 未允许）
        let ticket = gate
            .begin_plan(
                vec![call_1, call_2],
                ApprovalLevel::Change,
                vec!["web-1".into(), "web-2".into()],
            )
            .unwrap();
        assert_eq!(ticket.status, ApprovalStatus::Pending);
    }
}
