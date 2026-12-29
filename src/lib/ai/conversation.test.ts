import { describe, expect, it, vi } from "vitest";
import { logicalToolName, runConversation, type ConversationDeps } from "./conversation";
import type { ChatMessage, ToolCall, ToolOutcome, ToolSpec } from "../ipc/ai";

const specs: ToolSpec[] = [
  { name: "host.facts.get", description: "", risk: "readOnly", parameters: {} },
  { name: "monitor.snapshot", description: "", risk: "readOnly", parameters: {} },
  { name: "terminal.screen.read", description: "", risk: "readOnly", parameters: {} },
  { name: "hosts.select", description: "", risk: "readOnly", parameters: {} },
  { name: "shell.exec", description: "", risk: "approval", parameters: {} },
];

function outcome(callId: string, output: string): ToolOutcome {
  return { callId, output, truncated: false, exitCode: null, durationMs: null };
}

function call(id: string, name: string): ToolCall {
  return { id, name, arguments: { sessionId: "ssh-1" } };
}

function deps(overrides: Partial<ConversationDeps> = {}): ConversationDeps {
  return {
    specs,
    streamRound: vi.fn(async () => [] as ToolCall[]),
    executeHost: vi.fn(async (c: ToolCall) => outcome(c.id, "host-result")),
    executeUi: vi.fn(async (c: ToolCall) => outcome(c.id, "ui-result")),
    context: { screen: true, snapshot: true },
    ...overrides,
  };
}

const userMessage: ChatMessage = { role: "user", content: "查看负载" };

describe("logicalToolName", () => {
  it("normalizes wire names back to logical registry ids", () => {
    expect(logicalToolName(specs, "host_facts_get")).toBe("host.facts.get");
    expect(logicalToolName(specs, "host.facts.get")).toBe("host.facts.get");
    expect(logicalToolName(specs, "no_such_tool")).toBeNull();
  });
});

describe("runConversation", () => {
  it("returns history unchanged when the model requests no tools", async () => {
    const d = deps();
    const result = await runConversation(d, [userMessage]);
    expect(result).toEqual([userMessage]);
    expect(d.executeHost).not.toHaveBeenCalled();
  });

  it("routes host tools to executeHost and backfills assistant + tool messages", async () => {
    const d = deps({
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "host_facts_get")])
        .mockResolvedValueOnce([]),
    });
    const result = await runConversation(d, [userMessage]);
    expect(d.executeHost).toHaveBeenCalledWith(call("c1", "host_facts_get"), undefined);
    expect(d.executeUi).not.toHaveBeenCalled();
    expect(result[1]).toEqual({
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "host_facts_get", arguments: { sessionId: "ssh-1" } }],
    });
    expect(result[2]).toEqual({ role: "tool", content: "host-result", toolCallId: "c1" });
  });

  it("routes UI-side tools to executeUi with the logical name", async () => {
    const d = deps({
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "hosts_select")])
        .mockResolvedValueOnce([]),
    });
    await runConversation(d, [userMessage]);
    expect(d.executeUi).toHaveBeenCalledWith(call("c1", "hosts_select"), "hosts.select");
    expect(d.executeHost).not.toHaveBeenCalled();
  });

  it("blocks screen injection when the context gate is closed", async () => {
    const d = deps({
      context: { screen: false, snapshot: true },
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "terminal_screen_read")])
        .mockResolvedValueOnce([]),
    });
    const result = await runConversation(d, [userMessage]);
    expect(d.executeUi).not.toHaveBeenCalled();
    expect(result[2].content).toBe("error.ai.context_disabled");
  });

  it("blocks snapshot injection when the context gate is closed", async () => {
    const d = deps({
      context: { screen: true, snapshot: false },
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "monitor_snapshot")])
        .mockResolvedValueOnce([]),
    });
    const result = await runConversation(d, [userMessage]);
    expect(d.executeHost).not.toHaveBeenCalled();
    expect(result[2].content).toBe("error.ai.context_disabled");
  });

  it("executes gated tools when the context gate is open", async () => {
    const d = deps({
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "monitor_snapshot")])
        .mockResolvedValueOnce([]),
    });
    await runConversation(d, [userMessage]);
    expect(d.executeHost).toHaveBeenCalled();
  });

  it("backfills an error result for unknown tools without executing", async () => {
    const d = deps({
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "rm_rf")])
        .mockResolvedValueOnce([]),
    });
    const result = await runConversation(d, [userMessage]);
    expect(d.executeHost).not.toHaveBeenCalled();
    expect(d.executeUi).not.toHaveBeenCalled();
    expect(result[2].content).toBe("error.ai.tool_unknown");
  });

  it("fails closed for approval tools when no approval hook is wired", async () => {
    const d = deps({
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "shell_exec")])
        .mockResolvedValueOnce([]),
    });
    const result = await runConversation(d, [userMessage]);
    expect(d.executeHost).not.toHaveBeenCalled();
    expect(result[2].content).toBe("error.ai.approval_denied");
  });

  it("throws ai.loop_limit when tool rounds exceed the cap", async () => {
    const d = deps({
      maxRounds: 2,
      streamRound: vi.fn(async () => [call("c1", "host_facts_get")]),
    });
    await expect(runConversation(d, [userMessage])).rejects.toMatchObject({ code: "ai.loop_limit" });
  });

  it("requests approval before host execution and passes the approval id", async () => {
    const approve = vi.fn(async (c: ToolCall) => (c.name === "shell_exec" ? "approval-1" : null));
    const executeHost = vi.fn(async (c: ToolCall, approvalId?: string) => outcome(c.id, approvalId ?? "none"));
    const d = deps({
      approve,
      executeHost,
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "shell_exec"), call("c2", "host_facts_get")])
        .mockResolvedValueOnce([]),
    });
    const result = await runConversation(d, [userMessage]);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(approve).toHaveBeenCalledWith(call("c1", "shell_exec"));
    expect(executeHost).toHaveBeenNthCalledWith(1, call("c1", "shell_exec"), "approval-1");
    expect(executeHost).toHaveBeenNthCalledWith(2, call("c2", "host_facts_get"), undefined);
    expect(result[2].content).toBe("approval-1");
  });

  it("backfills ai.approval_denied without executing when approval is refused", async () => {
    const executeHost = vi.fn(async (c: ToolCall) => outcome(c.id, "ran"));
    const d = deps({
      approve: vi.fn(async () => null),
      executeHost,
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "shell_exec")])
        .mockResolvedValueOnce([]),
    });
    const result = await runConversation(d, [userMessage]);
    expect(executeHost).not.toHaveBeenCalled();
    expect(result[2].content).toBe("error.ai.approval_denied");
  });

  it("does not ask approval for read-only host tools", async () => {
    const approve = vi.fn(async () => "unexpected");
    const d = deps({
      approve,
      streamRound: vi
        .fn()
        .mockResolvedValueOnce([call("c1", "host_facts_get")])
        .mockResolvedValueOnce([]),
    });
    await runConversation(d, [userMessage]);
    expect(approve).not.toHaveBeenCalled();
  });
});
