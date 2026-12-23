import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { getMonitorSnapshot } from "./monitor";

describe("getMonitorSnapshot", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("returns null before any sample was collected", async () => {
    invokeMock.mockResolvedValue(null);
    expect(await getMonitorSnapshot()).toBeNull();
    expect(invokeMock).toHaveBeenCalledWith("get_monitor_snapshot", undefined);
  });

  it("returns the latest snapshot with camelCase payload", async () => {
    invokeMock.mockResolvedValue({
      uptimeSeconds: 86400,
      bootEpochSeconds: 1700000000,
      cpuModel: "Intel(R) Xeon(R)",
      cpuCores: 4,
      memoryTotalBytes: 8211472384,
      memoryUsedBytes: 3221225472,
      load1: 0.52,
      disks: [],
      interfaces: [],
      ports: [{ port: 22, process: "sshd" }],
      failedServices: ["nginx.service"],
      processTop: [],
      degraded: [],
    });
    const snapshot = await getMonitorSnapshot();
    expect(snapshot?.uptimeSeconds).toBe(86400);
    expect(snapshot?.ports[0].process).toBe("sshd");
    expect(snapshot?.failedServices).toEqual(["nginx.service"]);
  });
});
