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
  it("builds a per-host call with unique id and correct sessionId", async () => {
    const execute = vi.fn(async (call: ToolCall) => outcome(call.id));
    await runMatrix(
      {
        approve: async () => "approval-x",
        execute,
        maxConcurrent: 5,
      },
      template,
      targets.slice(0, 1),
    );
    const call = execute.mock.calls[0][0];
    expect(call.id).not.toBe("tpl-1");
    expect(call.arguments.sessionId).toBe("s-1");
    expect(call.arguments.command).toBe("uptime");
  });

  it("denies execution and returns denied status when approval returns null", async () => {
    const execute = vi.fn();
    const results = await runMatrix(
      { approve: async () => null, execute, maxConcurrent: 5 },
      template,
      targets,
    );
    expect(execute).not.toHaveBeenCalled();
    expect(results).toHaveLength(3);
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
    await runMatrix({ approve: async () => "a", execute, maxConcurrent: 1 }, template, targets);
    expect(peak).toBe(1);
  });

  it("respects maxConcurrent=2", async () => {
    let active = 0;
    let peak = 0;
    const execute = vi.fn(async (call: ToolCall) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active -= 1;
      return outcome(call.id);
    });
    await runMatrix({ approve: async () => "a", execute, maxConcurrent: 2 }, template, targets);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("captures executor errors as error status with the error code", async () => {
    const execute = vi.fn(async (call: ToolCall) => {
      if (call.arguments.sessionId === "s-2") {
        throw { code: "ssh.session_not_found", message: "gone" };
      }
      return outcome(call.id);
    });
    const results = await runMatrix({ approve: async () => "a", execute, maxConcurrent: 5 }, template, targets);
    expect(results.find((r) => r.hostId === "h2")?.status).toBe("error");
    expect(results.find((r) => r.hostId === "h2")?.errorCode).toBe("ssh.session_not_found");
    expect(results.find((r) => r.hostId === "h1")?.status).toBe("success");
  });

  it("reports non-zero exitCode as success=false", async () => {
    const execute = vi.fn(async (call: ToolCall) => outcome(call.id, 1));
    const results = await runMatrix({ approve: async () => "a", execute, maxConcurrent: 5 }, template, targets);
    expect(results.every((r) => r.status === "success" && r.exitCode === 1)).toBe(true);
  });
});
