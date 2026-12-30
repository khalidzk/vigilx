import { render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { createSettingsService } from "../../lib/settings/service";
import { MemoryStorage } from "../../lib/settings/storage";
import { SettingsProvider } from "../../lib/settings/provider";
import { collectMonitor, type MonitorSnapshot } from "../../lib/ipc/monitor";
import MonitorPanel from "./MonitorPanel";
import { resetSharedMonitorScheduler } from "../../lib/monitor/scheduler";
import { historyDatabase } from "../../lib/ipc/history-db";
import { fireEvent } from "@solidjs/testing-library";

vi.mock("../../lib/ipc/monitor", () => ({ collectMonitor: vi.fn() }));
vi.mock("../../lib/ipc/facts", () => ({
  collectHostFacts: vi.fn(async () => ({
    osId: "debian",
    osVersion: "12",
    osPretty: "Debian GNU/Linux 12 (bookworm)",
    kernel: "6.1.0-13-amd64",
    arch: "x86_64",
    uptimeSeconds: 259200,
    virt: "kvm",
    cpuModel: "Intel Xeon",
    cpuCores: 4,
    memTotalBytes: 34359738368,
    mounts: ["/"],
    init: "systemd",
    pkgManager: "apt",
    runtimes: [{ name: "docker", version: "24.0.7" }, { name: "podman", version: null }],
    ports: [{ port: 22, process: "sshd" }],
    addresses: ["10.0.0.5"],
    failedUnits: [],
    riskyUnits: ["redis.service"],
    cronCount: 3,
    users: ["root", "ubuntu"],
    degraded: [],
  })),
}));
vi.mock("../../lib/ipc/history-db", () => ({
  historyDatabase: vi.fn(async () => ({
    append: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue([]),
    prune: vi.fn().mockResolvedValue(undefined),
  })),
}));

const GIB = 1024 ** 3;

function snapshot(overrides: Partial<MonitorSnapshot> = {}): MonitorSnapshot {
  return {
    uptimeSeconds: 2 * 86400 + 11 * 3600,
    bootEpochSeconds: null,
    cpuModel: "test cpu",
    cpuCores: 4,
    memoryTotalBytes: 32 * GIB,
    memoryUsedBytes: 1.2 * GIB,
    load1: 0.4,
    disks: [{ mount: "/", totalBytes: 256 * GIB, usedBytes: 120 * GIB }],
    interfaces: [{ name: "eth0", rxBytes: 100_000, txBytes: 50_000 }],
    ports: [],
    failedServices: ["unit-a.service"],
    processTop: [],
    degraded: [],
    ...overrides,
  };
}

function renderPanel(connected = true) {
  const i18n = createI18n("zh-CN");
  const service = createSettingsService(new MemoryStorage());
  return render(() => (
    <I18nProvider i18n={i18n}>
      <SettingsProvider service={service}>
        <MonitorPanel
          hostname="dev"
          address="127.0.0.1:2222"
          sessionId="s1"
          connected={connected}
        />
      </SettingsProvider>
    </I18nProvider>
  ));
}

describe("MonitorPanel", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
    vi.setSystemTime(0);
    vi.mocked(collectMonitor).mockReset();
    vi.spyOn(performance, "now").mockImplementation(() => Date.now());
  });

  afterEach(() => {
    resetSharedMonitorScheduler();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function mockCollected(implementation: () => MonitorSnapshot | Promise<MonitorSnapshot>) {
    vi.mocked(collectMonitor).mockImplementation(async () => {
      const snapshot = await implementation();
      return { snapshot, receivedAt: Date.now(), monotonicAt: performance.now() };
    });
  }

  it("renders memory, disk and uptime from the collected snapshot", async () => {
    mockCollected(() => snapshot());
    const { getByTestId, getByText } = renderPanel();

    await vi.waitFor(() =>
      expect(getByTestId("monitor-memory-percent").textContent).toBe("3.8"),
    );
    expect(getByText("1.2 / 32.0 GB")).toBeTruthy();
    // collect.sh 只给 1 分钟负载：CPU 近似 = min(load1, cores) / cores，0.4 / 4 核 → 10.0%
    expect(getByTestId("monitor-cpu-percent").textContent).toBe("10.0");
    expect(getByTestId("monitor-disk-percent").textContent).toBe("46.9");
    expect(getByText("120.0 / 256.0 GB")).toBeTruthy();
    expect(getByText("2 天 11 小时")).toBeTruthy();
    expect(document.querySelector('[data-testid="monitor-failed-service"]')?.textContent).toContain("unit-a.service");
    expect(vi.mocked(collectMonitor)).toHaveBeenCalledWith("s1");
  });

  it("keeps network rates at the placeholder until the second sample arrives", async () => {
    vi.mocked(collectMonitor)
      .mockResolvedValueOnce({ snapshot: snapshot(), receivedAt: 0, monotonicAt: 1000 })
      .mockResolvedValue({
        snapshot: snapshot({ interfaces: [{ name: "eth0", rxBytes: 151_200, txBytes: 55_120 }] }),
        receivedAt: 1000,
        monotonicAt: 2000,
      });
    const { getByTestId } = renderPanel();

    await vi.waitFor(() =>
      expect(getByTestId("monitor-network-rate").textContent).toContain("—"),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() =>
      expect(getByTestId("monitor-network-rate").textContent).toContain("↓ 50.0 KB/s"),
    );
    expect(getByTestId("monitor-network-rate").textContent).toContain("↑ 5.0 KB/s");
    expect(getByTestId("monitor-network-iface").textContent).toContain("eth0");
  });

  it("falls back to placeholders when disks or interfaces are missing", async () => {
    mockCollected(() => snapshot({ disks: [], interfaces: [] }));
    const { getByTestId } = renderPanel();

    await vi.waitFor(() =>
      expect(getByTestId("monitor-memory-percent").textContent).toBe("3.8"),
    );
    expect(getByTestId("monitor-disk-percent").textContent).toBe("—");
    expect(getByTestId("monitor-network-rate").textContent).toContain("—");
  });

  it("does not collect while the session is disconnected", () => {
    renderPanel(false);

    expect(collectMonitor).not.toHaveBeenCalled();
  });

  it("lists degraded probes reported by the collector", async () => {
    mockCollected(() => snapshot({ degraded: ["services", "ss"] }));
    const { container } = renderPanel();

    await vi.waitFor(() =>
      expect(container.textContent).toContain("services, ss"),
    );
  });

  it("clears the previous host's data when the session changes", async () => {
    vi.mocked(collectMonitor).mockImplementation(async () => {
      const calls = vi.mocked(collectMonitor).mock.calls.length;
      return {
        snapshot: calls > 2
          ? snapshot({ memoryUsedBytes: 8 * GIB, interfaces: [] })
          : calls === 2
            ? snapshot({ interfaces: [{ name: "eth0", rxBytes: 151_200, txBytes: 55_120 }] })
            : snapshot(),
        receivedAt: Date.now(),
        monotonicAt: calls * 1000,
      };
    });
    const [sessionId, setSessionId] = createSignal("s1");
    const i18n = createI18n("zh-CN");
    const service = createSettingsService(new MemoryStorage());
    const { getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <SettingsProvider service={service}>
          <MonitorPanel hostname="dev" address="127.0.0.1:2222" sessionId={sessionId()} connected />
        </SettingsProvider>
      </I18nProvider>
    ));
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() =>
      expect(getByTestId("monitor-network-rate").textContent).toMatch(/↓ \d+(\.\d+)? [KMG]?B\/s/),
    );
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.waitFor(() =>
      expect(getByTestId("monitor-net-sparkline").querySelector("svg")).not.toBeNull(),
    );

    setSessionId("s2");
    await vi.waitFor(() => expect(collectMonitor).toHaveBeenCalledWith("s2"));
    await vi.waitFor(() =>
      expect(getByTestId("monitor-memory-percent").textContent).toBe("25.0"),
    );
    expect(getByTestId("monitor-network-rate").textContent).toBe("—");
    expect(getByTestId("monitor-net-sparkline").querySelector("svg")).toBeNull();
  });

  it("stops polling and clears the timer when the session disconnects", async () => {
    mockCollected(() => snapshot());
    const [connected, setConnected] = createSignal(true);
    const i18n = createI18n("zh-CN");
    const service = createSettingsService(new MemoryStorage());
    render(() => (
      <I18nProvider i18n={i18n}>
        <SettingsProvider service={service}>
          <MonitorPanel hostname="dev" address="127.0.0.1:2222" sessionId="s1" connected={connected()} />
        </SettingsProvider>
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(collectMonitor).toHaveBeenCalledTimes(1));

    setConnected(false);
    await vi.advanceTimersByTimeAsync(15_000);

    expect(collectMonitor).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("applies a shorter interval without recreating the session registration", async () => {
    mockCollected(() => snapshot());
    const i18n = createI18n("zh-CN");
    const service = createSettingsService(new MemoryStorage());
    const { getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <SettingsProvider service={service}>
          <MonitorPanel hostname="dev" address="127.0.0.1:2222" sessionId="s1" connected />
        </SettingsProvider>
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(collectMonitor).toHaveBeenCalledTimes(1));
    const input = getByTestId("monitor-interval") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "500" } });
    await vi.advanceTimersByTimeAsync(500);
    // 精确推进 500ms 后第二次采集必须已发生；waitFor 会继续推进假时钟导致计数漂移。
    expect(vi.mocked(collectMonitor).mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(service.settings().monitor.intervalMs).toBe(500);
    expect(getByTestId("monitor-history-count")).toBeTruthy();
  });

  it("does not let stale history from the previous session overwrite the current one", async () => {
    mockCollected(() => snapshot());
    let resolveOldQuery: ((rows: Array<{ receivedAt: number; cpuPercent: number; memUsedBytes: number; rxBytesPerSecond: number }>) => void) | undefined;
    const query = vi.fn((sessionId: string) =>
      sessionId === "s1"
        ? new Promise<never[]>((resolve) => { resolveOldQuery = resolve as never; })
        : Promise.resolve([]),
    );
    vi.mocked(historyDatabase).mockResolvedValue({ append: vi.fn(), query, prune: vi.fn().mockResolvedValue(undefined) });
    const [sessionId, setSessionId] = createSignal("s1");
    const i18n = createI18n("zh-CN");
    const service = createSettingsService(new MemoryStorage());
    const { getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <SettingsProvider service={service}>
          <MonitorPanel hostname="dev" address="127.0.0.1:2222" sessionId={sessionId()} connected />
        </SettingsProvider>
      </I18nProvider>
    ));
    await vi.waitFor(() => expect(query).toHaveBeenCalledWith("s1", expect.any(Number)));
    setSessionId("s2");
    await vi.waitFor(() => expect(query).toHaveBeenCalledWith("s2", expect.any(Number)));
    resolveOldQuery?.([{ receivedAt: Date.now(), cpuPercent: 99, memUsedBytes: 1, rxBytesPerSecond: 1 }]);
    await vi.advanceTimersByTimeAsync(0);

    expect(getByTestId("monitor-history-count").textContent).toBe("0");
  });

  it("renders the host facts overview once connected and hides absent probes", async () => {
    mockCollected(() => snapshot());
    const { getByTestId } = renderPanel();
    await vi.waitFor(() =>
      expect(getByTestId("facts-os").textContent).toContain("Debian GNU/Linux 12"),
    );
    expect(getByTestId("facts-init").textContent).toContain("systemd / apt");
    expect(getByTestId("facts-runtimes").textContent).toContain("docker@24.0.7");
    expect(getByTestId("facts-runtimes").textContent).not.toContain("podman");
    expect(getByTestId("facts-users").textContent).toContain("root, ubuntu");
    expect(getByTestId("facts-cron").textContent).toContain("3");
  });

  it("does not fabricate facts when collection fails", async () => {
    mockCollected(() => snapshot());
    const { collectHostFacts } = await import("../../lib/ipc/facts");
    vi.mocked(collectHostFacts).mockRejectedValueOnce(new Error("exec failed"));
    const { queryByTestId, getByTestId } = renderPanel();
    await vi.waitFor(() =>
      expect(getByTestId("monitor-memory-percent").textContent).toBe("3.8"),
    );
    expect(queryByTestId("facts-os")).toBeNull();
  });
});
