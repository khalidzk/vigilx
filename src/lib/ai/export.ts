import { redactForProvider, type RedactionRules } from "./redact";

export interface ExportMessage {
  role: "user" | "assistant" | "tool" | "error";
  content: string;
  toolName?: string;
}

export interface ExportApproval {
  id: string;
  level: string;
  hosts: string[];
  command?: string;
  approved: boolean;
}

export interface ContextExportInput {
  messages: ExportMessage[];
  approvals?: ExportApproval[];
  errors?: string[];
}

const ROLE_LABEL: Record<ExportMessage["role"], string> = {
  user: "用户",
  assistant: "AI",
  tool: "工具结果",
  error: "错误",
};

/**
 * 上下文导出（SPEC-0006 §3.6 / PRD-AI-009）：Markdown 文本，导出前整文过脱敏门禁。
 * 不含供应商密钥、主机凭据；审批只含 ID / 级别 / 主机 / 脱敏命令 / 决议。
 */
export function buildContextExport(
  input: ContextExportInput,
  rules: RedactionRules,
  exportedAt = new Date(),
): string {
  const lines: string[] = [
    `# VigilX AI 上下文导出`,
    ``,
    `- 导出时间：${exportedAt.toISOString()}`,
    `- 消息数：${input.messages.length}`,
    ``,
    `## 对话`,
    ``,
  ];
  for (const message of input.messages) {
    const label = message.toolName ? `${ROLE_LABEL[message.role]}（${message.toolName}）` : ROLE_LABEL[message.role];
    lines.push(`### ${label}`);
    lines.push("");
    lines.push("```text");
    lines.push(message.content);
    lines.push("```");
    lines.push("");
  }
  if (input.approvals?.length) {
    lines.push(`## 审批记录`);
    lines.push("");
    lines.push(`| ID | 级别 | 主机 | 命令 | 决议 |`);
    lines.push(`|---|---|---|---|---|`);
    for (const approval of input.approvals) {
      const command = (approval.command ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
      lines.push(
        `| ${approval.id} | ${approval.level} | ${approval.hosts.join(", ")} | ${command} | ${approval.approved ? "通过" : "拒绝"} |`,
      );
    }
    lines.push("");
  }
  if (input.errors?.length) {
    lines.push(`## 错误`);
    lines.push("");
    for (const error of input.errors) lines.push(`- ${error}`);
    lines.push("");
  }
  return redactForProvider(lines.join("\n"), rules);
}
