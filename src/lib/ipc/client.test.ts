import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { invokeCommand } from "./client";

describe("invokeCommand", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("passes command and typed args to Tauri", async () => {
    invokeMock.mockResolvedValue({ exitCode: 0 });
    const result = await invokeCommand<{ exitCode: number }>("exec_ssh", {
      command: "echo ok",
    });

    expect(invokeMock).toHaveBeenCalledWith("exec_ssh", {
      command: "echo ok",
    });
    expect(result.exitCode).toBe(0);
  });
});
