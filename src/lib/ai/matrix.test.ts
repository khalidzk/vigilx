import { describe, expect, it, vi } from "vitest";
import { runMatrix, type MatrixTarget } from "./matrix";
import type { ToolCall, ToolOutcome } from "../ipc/ai";

const template: ToolCall = {
  id: "tpl-1",
  name: "shell_exec",
  arguments: { sessionId: "template", command: "uptime" },
};

const targets: MatrixTarget[] = [
  { hostId: "h1", hostname: "web-1", sessionId: "s-1" },
  { hostId: "h2", hostname: "web-2", sessionId: "s-2" },
  { hostId: "h3", hostname: "db-1", sessionId: "s-3" },
];

function outcome(callId: string, exitCode: number | null = 0): ToolOutcome {
  return { callId, output: `ok-${callId}`, truncated: false, exitCode, durationMs: 42 };
}

describe("runMatrix", () => {
  it("requests plan-level approval once with all per-host calls", async () => {
    const approvePlan = vi.fn(async (_calls: ToolCall[]) => "plan-1");
    const execute = vi.fn(async (call: ToolCall, _approvalId?: string) => outcome(call.id));
    await runMatrix({ approvePlan, execute, maxConcurrent: 5 }, template, targets);
    expect(approvePlan).toHaveBeenCalledTimes(1);
    const calls = approvePlan.mock.calls[0][0];
    expect(calls).toHaveLength(3);
    expect(calls[0]?.arguments.sessionId).toBe("s-1");
    expect(calls[2]?.arguments.sessionId).toBe("s-3");
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute.mock.calls.every((call) => call[1] === "plan-1")).toBe(true);
  });

  it("returns all denied when plan approval returns null without executing", async () => {
    const execute = vi.fn();
    const results = await runMatrix(
      { approvePlan: async () => null, execute, maxConcurrent: 5 },
      template,
      targets,
    );
    expect(execute).not.toHaveBeenCalled();
    expect(results.every((r) => r.status === "denied")).toBe(true);
  });

  it("respects maxConcurrent=1 (serial execution)", async () => {
    let active = 0;
    let peak = 0;
    const execute = vi.fn(async (call: ToolCall) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active -= 1;
      return outcome(call.id);
    });
    await runMatrix({ approvePlan: async () => "a", execute, maxConcurrent: 1 }, template, targets);
    expect(peak).toBe(1);
  });

  it("captures executor errors as error status with the error code", async () => {
    const execute = vi.fn(async (call: ToolCall) => {
      if (call.arguments.sessionId === "s-2") {
        throw { code: "ssh.session_not_found", message: "gone" };
      }
      return outcome(call.id);
    });
    const results = await runMatrix({ approvePlan: async () => "a", execute, maxConcurrent: 5 }, template, targets);
    expect(results.find((r) => r.hostId === "h2")?.status).toBe("error");
    expect(results.find((r) => r.hostId === "h2")?.errorCode).toBe("ssh.session_not_found");
    expect(results.find((r) => r.hostId === "h1")?.status).toBe("success");
  });

  it("marks outputs that differ from the first successful host", async () => {
    const execute = vi.fn(async (call: ToolCall) => {
      if (call.arguments.sessionId === "s-2") {
        return { callId: call.id, output: "different", truncated: false, exitCode: 0, durationMs: 1 };
      }
      return { callId: call.id, output: "same", truncated: false, exitCode: 0, durationMs: 1 };
    });
    const results = await runMatrix({ approvePlan: async () => "a", execute, maxConcurrent: 5 }, template, targets);
    expect(results[0].differs).toBe(false);
    expect(results[1].differs).toBe(true);
    expect(results[2].differs).toBe(false);
  });

  it("does not mark differs when all outputs are identical", async () => {
    const execute = vi.fn(async () => ({ callId: "x", output: "same", truncated: false, exitCode: 0, durationMs: 1 }));
    const results = await runMatrix({ approvePlan: async () => "a", execute, maxConcurrent: 5 }, template, targets);
    expect(results.every((r) => r.differs === false)).toBe(true);
  });
});
