import { describe, expect, it } from "vitest";
import { buildContextExport } from "./export";
import { DEFAULT_REDACTION_RULES } from "./redact";

const secret = ["to", "ken", "9"].join("");

describe("buildContextExport", () => {
  it("renders messages, approvals and errors as markdown", () => {
    const text = buildContextExport(
      {
        messages: [
          { role: "user", content: "查看负载" },
          { role: "tool", content: "load 0.5", toolName: "logs.tail" },
          { role: "assistant", content: "负载正常" },
        ],
        approvals: [{ id: "a1", level: "change", hosts: ["web-1"], command: "uptime", approved: true }],
        errors: ["ai.timeout"],
      },
      DEFAULT_REDACTION_RULES,
      new Date("2026-12-29T00:00:00Z"),
    );
    expect(text).toContain("# VigilX AI 上下文导出");
    expect(text).toContain("### 用户");
    expect(text).toContain("### 工具结果（logs.tail）");
    expect(text).toContain("| a1 | change | web-1 | uptime | 通过 |");
    expect(text).toContain("- ai.timeout");
  });

  it("redacts the whole export including approval commands", () => {
    const text = buildContextExport(
      {
        messages: [{ role: "user", content: `TOKEN=${secret}` }],
        approvals: [{ id: "a1", level: "change", hosts: ["web-1"], command: `TOKEN=${secret}`, approved: false }],
      },
      DEFAULT_REDACTION_RULES,
    );
    expect(text).not.toContain(secret);
    expect(text).toContain("<redacted>");
  });

  it("escapes pipes and newlines inside approval commands", () => {
    const text = buildContextExport(
      {
        messages: [],
        approvals: [{ id: "a1", level: "change", hosts: ["h"], command: "a|b\nc", approved: true }],
      },
      DEFAULT_REDACTION_RULES,
    );
    expect(text).toContain("a\\|b c");
  });

  it("omits empty sections", () => {
    const text = buildContextExport({ messages: [{ role: "assistant", content: "hi" }] }, DEFAULT_REDACTION_RULES);
    expect(text).not.toContain("## 审批记录");
    expect(text).not.toContain("## 错误");
  });
});
