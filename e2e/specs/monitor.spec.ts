import { browser, $ } from "@wdio/globals";
import type {} from "@wdio/tauri-service";

async function exists(selector: string): Promise<boolean> {
  return $(selector).isExisting();
}

describe("monitor panel", () => {
  beforeEach(async () => {
    await browser.setWindowRect(0, 0, 1440, 900);
  });

  it("switches history range, adjusts interval and renders process/port cards", async () => {
    await browser.url("/");
    await browser.refresh();
    await browser.waitUntil(() => exists('[data-testid="host-item-h1"]'));

    const snapshot = {
      uptimeSeconds: 2 * 86400 + 3600,
      bootEpochSeconds: null,
      cpuModel: "demo",
      cpuCores: 4,
      memoryTotalBytes: 32 * 1024 ** 3,
      memoryUsedBytes: 2 * 1024 ** 3,
      load1: 0.4,
      disks: [{ mount: "/", totalBytes: 256 * 1024 ** 3, usedBytes: 128 * 1024 ** 3 }],
      interfaces: [{ name: "eth0", rxBytes: 100_000, txBytes: 50_000 }],
      ports: [{ port: 22, process: "sshd" }],
      failedServices: ["unit-a.service"],
      processTop: [{ pid: 42, cpuPercent: 25.5, memPercent: 3.5, command: "demo-proc" }],
      degraded: [],
    };
    const collect = await browser.tauri.mock("collect_monitor");
    await collect.mockResolvedValue(snapshot);

    const facts = await browser.tauri.mock("collect_host_facts");
    await facts.mockResolvedValue({
      osId: "debian",
      osVersion: "12",
      osPretty: "Debian GNU/Linux 12 (bookworm)",
      kernel: "6.1.0-13-amd64",
      arch: "x86_64",
      uptimeSeconds: 259200,
      virt: "kvm",
      cpuModel: "demo",
      cpuCores: 4,
      memTotalBytes: 34359738368,
      mounts: ["/"],
      init: "systemd",
      pkgManager: "apt",
      runtimes: [{ name: "docker", version: "24.0.7" }],
      ports: [{ port: 22, process: "sshd" }],
      addresses: ["10.0.0.5"],
      failedUnits: [],
      riskyUnits: [],
      cronCount: 3,
      users: ["root"],
      degraded: [],
    });

    const credential = await browser.tauri.mock("credential_get");
    await credential.mockResolvedValue("dev-only-placeholder");
    const connect = await browser.tauri.mock("connect_ssh");
    await connect.mockResolvedValue({ host: "127.0.0.1", port: 2222, sessionId: "s-e2e", user: "vigilx" });
    const open = await browser.tauri.mock("open_pty");
    await open.mockResolvedValue({ channelId: 1 });
    const write = await browser.tauri.mock("write_pty");
    await write.mockResolvedValue(undefined);
    await $('[data-testid="host-item-h1"]').click();
    await browser.waitUntil(
      async () => (await $('[data-testid="terminal-status"]').getAttribute("data-status")) === "connected",
    );
    await browser.waitUntil(() => exists('[data-testid="monitor-process-row"]'));
    await browser.waitUntil(() => exists('[data-testid="monitor-port-row"]'));
    await browser.waitUntil(() => exists('[data-testid="monitor-failed-service"]'));
    await browser.waitUntil(
      async () => (await $('[data-testid="facts-os"]').getText()).includes("Debian GNU/Linux 12"),
    );
    await browser.waitUntil(
      async () => (await $('[data-testid="facts-runtimes"]').getText()).includes("docker@24.0.7"),
    );

    // 历史范围切换：按 value 选择，不依赖界面语言（LESSONS §12）。
    await $('[data-testid="monitor-range"]').selectByAttribute("value", "5m");
    await browser.waitUntil(() => exists('[data-testid="monitor-history-count"]'));

    // 刷新间隔改为 1500ms 并立即生效（schema 校验通过）
    await browser.execute(() => {
      const input = document.querySelector<HTMLInputElement>('[data-testid="monitor-interval"]');
      if (!input) throw new Error("interval input missing");
      input.value = "1500";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await browser.waitUntil(
      async () => (await $('[data-testid="monitor-interval"]').getValue()) === "1500",
    );
  });
});
