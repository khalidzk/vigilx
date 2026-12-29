import { describe, expect, it, vi } from "vitest";
import { classifyAiToolCall, createApprovalManager } from "./approval";
import type { ToolCall, ToolSpec } from "../ipc/ai";
import type { Settings } from "../settings/schema";

const specs: ToolSpec[] = [
  { name: "host.facts.get", description: "", risk: "readOnly", parameters: {} },
  { name: "monitor.snapshot", description: "", risk: "readOnly", parameters: {} },
  { name: "shell.exec", description: "", risk: "approval", parameters: {} },
  { name: "sftp.write", description: "", risk: "approval", parameters: {} },
];

function settings(overrides: Partial<Settings["ai"]["approval"]> = {}): Settings["ai"]["approval"] {
  return { readOnlyAllowlist: [], maxConcurrent: 5, ...overrides };
}

function shell(command: string): ToolCall {
  return { id: "call-1", name: "shell_exec", arguments: { sessionId: "ssh-1", command } };
}

describe("classifyAiToolCall", () => {
  it("keeps registry read-only tools read-only", () => {
    const result = classifyAiToolCall(specs, { id: "c1", name: "host_facts_get", arguments: { sessionId: "s" } }, settings());
    expect(result.level).toBe("readonly");
    expect(result.logicalName).toBe("host.facts.get");
  });

  it("classifies fixed read-only shell commands and configured extras", () => {
    expect(classifyAiToolCall(specs, shell("df -h"), settings()).level).toBe("readonly");
    expect(classifyAiToolCall(specs, shell("systemctl status sshd"), settings()).level).toBe("readonly");
    expect(classifyAiToolCall(specs, shell("docker ps"), settings()).level).toBe("readonly");
    expect(classifyAiToolCall(specs, shell("systemctl restart nginx"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("nginx -t"), settings({ readOnlyAllowlist: ["nginx -t"] })).level).toBe("readonly");
  });

  it("fail-closes shell metacharacters instead of trusting the first command", () => {
    for (const command of [
      "ls > /tmp/x",
      "cat < /tmp/input",
      "cat $(touch /tmp/pwn)",
      "cat `touch /tmp/pwn`",
      "ls & rm file",
      "ls (subshell)",
      "ls {brace}",
      "/tmp/ls",
      "'/tmp/cat' /tmp/input",
      "cat \"$(touch /tmp/pwn)\"",
      "cat \"`touch /tmp/pwn`\"",
      "cat \\' > /tmp/x",
      "cat $'\\'' > /tmp/x",
    ]) {
      expect(classifyAiToolCall(specs, shell(command), settings()).level).toBe("change");
    }
    expect(classifyAiToolCall(specs, shell("/usr/bin/df -h"), settings()).level).toBe("readonly");
  });

  it("keeps dangerous core rules above the user allowlist", () => {
    const result = classifyAiToolCall(specs, shell("nginx -t && rm -rf /"), settings({ readOnlyAllowlist: ["nginx -t && rm -rf /"] }));
    expect(result.level).toBe("dangerous");
  });

  it("treats mutating journalctl usage as change while keeping queries readonly", () => {
    expect(classifyAiToolCall(specs, shell("journalctl -u ssh"), settings()).level).toBe("readonly");
    expect(classifyAiToolCall(specs, shell("journalctl --vacuum-size=1K"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --rotate"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --flush"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --cursor-file=/tmp/cursor"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --setup-keys"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --sync"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --smart-relinquish-var"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --update-catalog"), settings()).level).toBe("change");
    expect(classifyAiToolCall(specs, shell("journalctl --definitely-not-a-query"), settings()).level).toBe("change");
  });

  it("classifies sftp writes as change", () => {
    const result = classifyAiToolCall(
      specs,
      { id: "c2", name: "sftp_write", arguments: { sftpId: 1, path: "/tmp/a", content: "x" } },
      settings(),
    );
    expect(result.level).toBe("change");
  });

  it("rejects unknown tools as dangerous for approval safety", () => {
    expect(classifyAiToolCall(specs, { id: "c3", name: "rm_rf", arguments: {} }, settings()).level).toBe("dangerous");
  });
});
describe("createApprovalManager", () => {
  function context(level: "readonly" | "change" | "dangerous", hosts = ["web-1"]) {
    return { id: `approval-${hosts.join("-")}-${level}`, logicalName: "shell.exec", level, command: "uptime", hosts };
  }

  it("auto-approves read-only and audits the decision", () => {
    const onDecision = vi.fn();
    const manager = createApprovalManager({ now: () => 1, onDecision });
    const decision = manager.request(context("readonly"));
    expect(decision).toEqual({ approved: true, sessionAllowed: false, auto: true });
    expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ id: "approval-web-1-readonly" }), expect.objectContaining({ approved: true, auto: true }), 1);
  });

  it("rejects dangerous batch requests before creating a prompt", async () => {
    const onDecision = vi.fn();
    const manager = createApprovalManager({ now: () => 2, onDecision });
    const decision = await manager.request(context("dangerous", ["web-1", "web-2"]));
    expect(decision.approved).toBe(false);
    expect(manager.pending()).toEqual([]);
    expect(onDecision).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ approved: false, reason: "dangerous_batch_denied" }), 2);
  });

  it("rejects dangerous requests without exactly one host", async () => {
    const manager = createApprovalManager({ now: () => 21 });
    for (const hosts of [[], ["web-1", "web-2"]]) {
      const decision = await manager.request({ ...context("dangerous", hosts), id: `approval-hosts-${hosts.length}` });
      expect(decision.approved).toBe(false);
      expect(manager.pending()).toEqual([]);
    }
  });

  it("requires the exact hostname for dangerous single-host confirmation", async () => {
    const manager = createApprovalManager({ now: () => 3 });
    manager.request(context("dangerous"));
    const id = manager.pending()[0].id;
    const decision = manager.pendingPromise(id);
    expect(manager.pending()).toHaveLength(1);
    manager.resolve(id, { approved: true, confirmation: "db-1" });
    await expect(decision).resolves.toMatchObject({ approved: false, reason: "hostname_mismatch" });
  });

  it("resolves change approvals and remembers session-allowed commands", async () => {
    const manager = createApprovalManager({ now: () => 4 });
    manager.request(context("change"));
    const id = manager.pending()[0].id;
    const decision = manager.pendingPromise(id);
    manager.resolve(id, { approved: true, sessionAllowed: true });
    await expect(decision).resolves.toEqual({ approved: true, sessionAllowed: true, auto: false });
    const second = manager.request(context("change"));
    expect(second).toEqual({ approved: true, sessionAllowed: true, auto: true });
    expect(manager.pending()).toEqual([]);
  });

  it("never grants session allowance for dangerous actions", async () => {
    const manager = createApprovalManager({ now: () => 31 });
    manager.request(context("dangerous"));
    const id = manager.pending()[0].id;
    const decision = manager.pendingPromise(id);
    manager.resolve(id, { approved: true, sessionAllowed: true, confirmation: "web-1" });
    await expect(decision).resolves.toMatchObject({ approved: true, sessionAllowed: false });
    manager.request({ ...context("dangerous"), id: "approval-danger-next" });
    expect(manager.pending()).toHaveLength(1);
    const nextId = manager.pending()[0].id;
    const nextDecision = manager.pendingPromise(nextId);
    manager.resolve(nextId, { approved: false, sessionAllowed: true });
    await expect(nextDecision).resolves.toMatchObject({ approved: false, sessionAllowed: false });
    manager.request({ ...context("dangerous"), id: "approval-danger-denied" });
    expect(manager.pending()).toHaveLength(1);
    const deniedId = manager.pending()[0].id;
    const deniedDecision = manager.pendingPromise(deniedId);
    manager.resolve(deniedId, { approved: false });
    await expect(deniedDecision).resolves.toMatchObject({ approved: false });
  });

  it("scopes session allowance to the same tool, hosts and command", async () => {
    const manager = createApprovalManager({ now: () => 5 });
    manager.request(context("change"));
    const firstId = manager.pending()[0].id;
    manager.resolve(firstId, { approved: true, sessionAllowed: true });
    const sameScope = await manager.request({ ...context("change"), id: "approval-next", command: "uptime" });
    expect(sameScope.auto).toBe(true);
    manager.request({ ...context("change", ["web-2"]), id: "approval-other" });
    const otherHosts = manager.pendingPromise("approval-other");
    manager.resolve("approval-other", { approved: false });
    const denied = await otherHosts;
    manager.request({ ...context("change", ["web-2"]), id: "approval-denied" });
    const deniedDecision = manager.pendingPromise("approval-denied");
    manager.resolve("approval-denied", { approved: false });
    expect(denied.approved).toBe(false);
    await expect(deniedDecision).resolves.toMatchObject({ approved: false });
  });
});
