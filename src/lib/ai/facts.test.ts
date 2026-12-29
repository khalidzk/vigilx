import { describe, expect, it } from "vitest";
import { serializeFactsForPrompt } from "./facts";
import type { HostFacts } from "../ipc/facts";

const facts: HostFacts = {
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
  mounts: ["/", "/data"],
  init: "systemd",
  pkgManager: "apt",
  runtimes: [
    { name: "docker", version: "24.0.7" },
    { name: "podman", version: null },
  ],
  ports: [{ port: 22, process: "sshd" }],
  addresses: ["10.0.0.5"],
  failedUnits: ["unit-a.service"],
  riskyUnits: [],
  cronCount: 3,
  users: ["root", "ubuntu"],
  degraded: [],
};

describe("serializeFactsForPrompt", () => {
  it("keeps identity and resources, drops absent runtimes, within budget", () => {
    const { text, truncated } = serializeFactsForPrompt(facts);
    expect(truncated).toBe(false);
    expect(text).toContain("Debian GNU/Linux 12");
    expect(text).toContain("docker@24.0.7");
    expect(text).not.toContain("podman");
    expect(text).toContain("\"cronCount\":3");
  });

  it("drops low-value lists first when over budget and marks truncated", () => {
    const manyUsers: HostFacts = { ...facts, users: Array.from({ length: 200 }, (_, i) => `user${i}`) };
    const { text, truncated } = serializeFactsForPrompt(manyUsers, 600);
    expect(truncated).toBe(true);
    expect(text).not.toContain("user199");
    expect(text).toContain("kernel");
    expect(text.length).toBeLessThanOrEqual(600);
  });

  it("cron degradation stays absent instead of a fake zero", () => {
    const degraded: HostFacts = { ...facts, cronCount: null, degraded: ["cron"] };
    const { text } = serializeFactsForPrompt(degraded);
    expect(text).not.toContain("cronCount");
    expect(text).toContain("\"degraded\":\"cron\"");
  });

  it("hard-truncates honestly when even the core exceeds the budget", () => {
    const { text, truncated } = serializeFactsForPrompt(facts, 50);
    expect(truncated).toBe(true);
    expect(text.length).toBe(50);
  });
});
