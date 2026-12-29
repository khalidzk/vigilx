import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectMonitor, type MonitorSnapshot } from "../ipc/monitor";
import { MonitorScheduler, type MonitorScheduleConfig } from "./scheduler";

vi.mock("../ipc/monitor", () => ({ collectMonitor: vi.fn() }));

const SNAPSHOT = { snapshot: { memoryUsedBytes: 1, cpuCores: 1 } as MonitorSnapshot, receivedAt: 0, monotonicAt: 0 };

function config(overrides: Partial<MonitorScheduleConfig> = {}): MonitorScheduleConfig {
  return {
    intervalMs: 1000,
    processIntervalMs: 1000,
    diskIntervalMs: 1000,
    systemIntervalMs: 1000,
    maxConcurrentSessions: 1,
    ...overrides,
  };
}

describe("MonitorScheduler", () => {
  let scheduler: MonitorScheduler | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.mocked(collectMonitor).mockReset();
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });

  afterEach(() => {
    scheduler?.dispose();
    scheduler = undefined;
    vi.useRealTimers();
  });

  it("limits concurrent sessions and admits the next session after a collection finishes", async () => {
    let releaseFirst: ((snapshot: typeof SNAPSHOT) => void) | undefined;
    vi.mocked(collectMonitor).mockImplementation((sessionId) =>
      sessionId === "s1" && !releaseFirst
        ? new Promise((resolve) => { releaseFirst = resolve; })
        : new Promise<typeof SNAPSHOT>(() => undefined),
    );
    scheduler = new MonitorScheduler(config());
    scheduler.register("s1", { sessionId: "s1", apply: vi.fn(), onError: vi.fn() });
    scheduler.register("s2", { sessionId: "s2", apply: vi.fn(), onError: vi.fn() });

    expect(collectMonitor).toHaveBeenCalledTimes(1);
    expect(scheduler.activeInFlightCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(999);
    releaseFirst?.(SNAPSHOT);
    await vi.advanceTimersByTimeAsync(1);

    expect(collectMonitor).toHaveBeenCalledTimes(2);
    expect(vi.mocked(collectMonitor).mock.calls.map(([id]) => id)).toEqual(["s1", "s2"]);
  });

  it("pauses while hidden and resumes visible sessions without duplicate timers", async () => {
    vi.mocked(collectMonitor).mockResolvedValue(SNAPSHOT);
    scheduler = new MonitorScheduler(config({ intervalMs: 5000 }));
    const apply = vi.fn();
    scheduler.register("s1", { sessionId: "s1", apply, onError: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(apply).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(20000);
    expect(collectMonitor).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(collectMonitor).toHaveBeenCalledTimes(2);
  });

  it("applies a shorter interval immediately instead of waiting for the old timer", async () => {
    vi.mocked(collectMonitor).mockResolvedValue(SNAPSHOT);
    scheduler = new MonitorScheduler(config({ intervalMs: 60000 }));
    scheduler.register("s1", { sessionId: "s1", apply: vi.fn(), onError: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(collectMonitor).toHaveBeenCalledTimes(1);

    scheduler.updateConfig(config({ intervalMs: 500 }));
    await vi.advanceTimersByTimeAsync(500);

    expect(collectMonitor).toHaveBeenCalledTimes(2);
  });

  it("ignores late results after unregistering and stops scheduling", async () => {
    let resolveCollection: ((snapshot: typeof SNAPSHOT) => void) | undefined;
    vi.mocked(collectMonitor).mockImplementation(() => new Promise((resolve) => { resolveCollection = resolve; }));
    scheduler = new MonitorScheduler(config());
    const apply = vi.fn();
    scheduler.register("s1", { sessionId: "s1", apply, onError: vi.fn() });
    scheduler.unregister("s1");
    resolveCollection?.(SNAPSHOT);
    await vi.advanceTimersByTimeAsync(10000);

    expect(apply).not.toHaveBeenCalled();
    expect(scheduler.activeInFlightCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops a late result from a replaced registration and preserves the new request slot", async () => {
    let resolveOld: ((snapshot: typeof SNAPSHOT) => void) | undefined;
    let resolveNew: ((snapshot: typeof SNAPSHOT) => void) | undefined;
    vi.mocked(collectMonitor).mockImplementation(() => new Promise((resolve) => {
      if (vi.mocked(collectMonitor).mock.calls.length === 1) resolveOld = resolve;
      else resolveNew = resolve;
    }));
    scheduler = new MonitorScheduler(config({ intervalMs: 1000 }));
    const oldApply = vi.fn();
    const newApply = vi.fn();
    scheduler.register("s1", { sessionId: "s1", apply: oldApply, onError: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(resolveOld).toBeDefined();
    scheduler.register("s1", { sessionId: "s1", apply: newApply, onError: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    expect(collectMonitor).toHaveBeenCalledTimes(2);
    expect(resolveOld).toBeDefined();
    expect(scheduler.pendingRequestCount()).toBe(2);
    scheduler.register("s3", { sessionId: "s3", apply: vi.fn(), onError: vi.fn() });
    expect(collectMonitor).toHaveBeenCalledTimes(2);
    expect(scheduler.activeInFlightCount()).toBe(1);

    resolveOld?.(SNAPSHOT);
    await vi.advanceTimersByTimeAsync(2000);
    expect(oldApply).not.toHaveBeenCalled();
    expect(newApply).not.toHaveBeenCalled();
    expect(scheduler.activeInFlightCount()).toBe(1);

    resolveNew?.(SNAPSHOT);
    await vi.advanceTimersByTimeAsync(0);
    expect(newApply).toHaveBeenCalledTimes(1);
    expect(oldApply).not.toHaveBeenCalled();
  });

  it("does not collect faster than the configured interval when repeatedly scheduled", async () => {
    vi.mocked(collectMonitor).mockResolvedValue(SNAPSHOT);
    scheduler = new MonitorScheduler(config({ intervalMs: 1000, maxConcurrentSessions: 3 }));
    scheduler.register("s1", { sessionId: "s1", apply: vi.fn(), onError: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    scheduler.updateConfig(config({ intervalMs: 1000, maxConcurrentSessions: 3 }));
    await vi.advanceTimersByTimeAsync(999);
    expect(collectMonitor).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(collectMonitor).toHaveBeenCalledTimes(2);
  });

  it("refreshes process, disk and system groups from their own intervals using cached snapshots", async () => {
    vi.mocked(collectMonitor).mockImplementation(async () =>
      ({
        snapshot: { ...SNAPSHOT.snapshot, load1: vi.mocked(collectMonitor).mock.calls.length } as MonitorSnapshot,
        receivedAt: Date.now(),
        monotonicAt: Date.now(),
      }),
    );
    scheduler = new MonitorScheduler(config({ intervalMs: 1000, processIntervalMs: 2000, diskIntervalMs: 3000, systemIntervalMs: 3000 }));
    const apply = vi.fn();
    scheduler.register("s1", { sessionId: "s1", apply, onError: vi.fn() });
    await vi.advanceTimersByTimeAsync(0);
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(apply.mock.calls[0][1]).toEqual(["basic", "process", "disk", "system"]);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(2));
    expect(apply.mock.calls[1][1]).toEqual(["basic"]);
    expect(scheduler.latestSnapshot("s1")?.process.load1).toBe(1);
    expect(scheduler.latestSnapshot("s1")?.basic.load1).toBe(2);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(3));
    expect(apply.mock.calls[2][1]).toEqual(["basic", "process"]);
    expect(scheduler.latestSnapshot("s1")?.disk.load1).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(4));
    expect(apply.mock.calls[3][1]).toEqual(["basic", "disk", "system"]);
    expect(collectMonitor).toHaveBeenCalledTimes(4);
  });
});
