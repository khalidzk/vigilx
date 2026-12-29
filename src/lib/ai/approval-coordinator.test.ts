import { describe, expect, it, vi } from "vitest";
import { createApprovalCoordinator } from "./approval-coordinator";
import type { ToolCall, ToolSpec } from "../ipc/ai";
import type { ApprovalTicket } from "../ipc/bindings/ApprovalTicket";

const specs: ToolSpec[] = [
  { name: "host.facts.get", description: "", risk: "readOnly", parameters: {} },
  { name: "shell.exec", description: "", risk: "approval", parameters: {} },
];
const settings = { readOnlyAllowlist: [], maxConcurrent: 5 };

function shell(command: string): ToolCall {
  return { id: "c1", name: "shell_exec", arguments: { sessionId: "ssh-1", command } };
}

function ticket(overrides: Partial<ApprovalTicket> = {}): ApprovalTicket {
  return { id: "approval-1", level: "change", status: "pending", hosts: ["web-1"], command: "uptime", ...overrides };
}

type BeginFn = (call: ToolCall, level: ApprovalTicket["level"], hosts: string[]) => Promise<ApprovalTicket>;
type ResolveFn = (decision: { id: string; approved: boolean; sessionAllowed?: boolean; confirmation?: string }) => Promise<void>;

function coordinatorWith(begin: BeginFn, resolve: ResolveFn = vi.fn(async () => undefined)) {
  return createApprovalCoordinator({ specs: () => specs, settings: () => settings, hostOf: () => "web-1", begin, resolve });
}

describe("createApprovalCoordinator", () => {
  it("returns null for read-only calls without touching the backend", async () => {
    const begin = vi.fn();
    const result = await coordinatorWith(begin).request({ id: "c1", name: "host_facts_get", arguments: { sessionId: "ssh-1" } });
    expect(result).toBeNull();
    expect(begin).not.toHaveBeenCalled();
  });

  it("auto-passes when the backend already approved via session allowance", async () => {
    const begin = vi.fn(async () => ticket({ status: "approved" }));
    const result = await coordinatorWith(begin).request(shell("systemctl restart nginx"));
    expect(result).toBe("approval-1");
  });

  it("queues a card for pending tickets and resolves through the backend", async () => {
    const begin = vi.fn(async () => ticket());
    const resolve = vi.fn(async () => undefined);
    const coordinator = coordinatorWith(begin, resolve);
    const listener = vi.fn();
    coordinator.subscribe(listener);
    const promise = coordinator.request(shell("systemctl restart nginx"));
    await vi.waitFor(() => expect(coordinator.pending()).toHaveLength(1));
    expect(listener).toHaveBeenCalled();
    expect(begin.mock.calls[0]).toEqual([shell("systemctl restart nginx"), "change", ["web-1"]]);
    coordinator.resolve("approval-1", { approved: true, sessionAllowed: true });
    await expect(promise).resolves.toBe("approval-1");
    expect(resolve.mock.calls[0]).toEqual([{ id: "approval-1", approved: true, sessionAllowed: true }]);
    expect(coordinator.pending()).toEqual([]);
  });

  it("yields null when the user denies", async () => {
    const coordinator = coordinatorWith(vi.fn(async () => ticket()));
    const promise = coordinator.request(shell("uptime"));
    await vi.waitFor(() => expect(coordinator.pending()).toHaveLength(1));
    coordinator.resolve("approval-1", { approved: false });
    await expect(promise).resolves.toBeNull();
  });

  it("yields null when the backend refuses a dangerous batch or hostname mismatch", async () => {
    const begin = vi.fn(async () => {
      throw { code: "ai.approval_denied", message: "refused" };
    });
    await expect(coordinatorWith(begin).request(shell("rm -rf /"))).resolves.toBeNull();
  });
});
