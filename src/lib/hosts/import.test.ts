import { describe, expect, it } from "vitest";
import type { SshConfigEntry } from "../ipc/ssh-config";
import { mapSshConfigEntries } from "./import";

function entry(overrides: Partial<SshConfigEntry>): SshConfigEntry {
  return {
    host: "web-1",
    hostname: null,
    user: "deploy",
    port: null,
    identityFile: null,
    proxyJump: null,
    ...overrides,
  };
}

describe("mapSshConfigEntries", () => {
  it("maps a key host with hostname/port/identity", () => {
    const { inputs, skipped } = mapSshConfigEntries([
      entry({ hostname: "10.0.0.1", port: 2222, identityFile: "~/.ssh/id_ed25519" }),
    ]);
    expect(skipped).toEqual([]);
    expect(inputs[0]).toEqual({
      groupId: null,
      name: "web-1",
      address: "10.0.0.1",
      port: 2222,
      user: "deploy",
      authKind: "key",
      secret: null,
      keyPath: "~/.ssh/id_ed25519",
      jumpHostId: null,
      proxyKind: null,
      proxyAddress: null,
      proxyPort: null,
    });
  });

  it("maps identity-less entries to agent auth", () => {
    const { inputs } = mapSshConfigEntries([entry({})]);
    expect(inputs[0].authKind).toBe("agent");
  });

  it("skips entries without user or with proxy jump", () => {
    const { inputs, skipped } = mapSshConfigEntries([
      entry({ user: null }),
      entry({ host: "behind", proxyJump: "bastion" }),
    ]);
    expect(inputs).toEqual([]);
    expect(skipped).toEqual(["web-1（缺少 User）", "behind（跳板 bastion）"]);
  });
});
