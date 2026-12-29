import { describe, expect, it, vi } from "vitest";
import type { HostRecord } from "./model";
import { createHostsRepository, resolveConnectRequest } from "./repository";

const PLACEHOLDER = "dev-only-placeholder";

function fakeDatabase() {
  return {
    listGroups: vi.fn(async () => []),
    listHosts: vi.fn(async (): Promise<HostRecord[]> => []),
    createGroup: vi.fn(async () => undefined),
    renameGroup: vi.fn(async () => undefined),
    deleteGroup: vi.fn(async () => undefined),
    createHost: vi.fn(async () => undefined),
    updateHost: vi.fn(async () => undefined),
    deleteHost: vi.fn(async () => undefined),
    clearCredentialRef: vi.fn(async (_id: string) => undefined),
  };
}

function host(overrides: Partial<HostRecord> = {}): HostRecord {
  return {
    id: "host-1",
    groupId: null,
    name: "dev",
    address: "127.0.0.1",
    port: 2222,
    user: "vigilx",
    authKind: "password",
    credentialRef: null,
    keyPath: null,
    jumpHostId: null,
    proxyKind: null,
    proxyAddress: null,
    proxyPort: null,
    sortOrder: 0,
    ...overrides,
  };
}

describe("hosts repository", () => {
  it("stores the secret in the credential store, not in the row", async () => {
    const db = fakeDatabase();
    const credentials = {
      set: vi.fn(async () => undefined),
      get: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
    };
    const repo = createHostsRepository(async () => db, credentials);
    const record = host();
    await repo.createHost(record, "dev-only-placeholder");
    expect(credentials.set).toHaveBeenCalledWith("host-1", "dev-only-placeholder");
    expect(record.credentialRef).toBe("host-1");
    expect(db.createHost).toHaveBeenCalledWith(record);
  });

  it("creates key hosts without a passphrase (empty secret)", async () => {
    const db = fakeDatabase();
    const credentials = {
      set: vi.fn(async () => undefined),
      get: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
    };
    const repo = createHostsRepository(async () => db, credentials);
    const record = host({ authKind: "key", keyPath: "/tmp/key", credentialRef: null });
    await repo.createHost(record, "");
    expect(credentials.set).not.toHaveBeenCalled();
    expect(record.credentialRef).toBeNull();
    expect(db.createHost).toHaveBeenCalledWith(record);
  });

  it("keeps the existing credential when editing with a blank secret", async () => {
    const db = fakeDatabase();
    const credentials = {
      set: vi.fn(async () => undefined),
      get: vi.fn(async () => "kept"),
      delete: vi.fn(async () => undefined),
    };
    const repo = createHostsRepository(async () => db, credentials);
    const record = host({ credentialRef: "host-1" });
    await repo.updateHost(record, null);
    expect(credentials.set).not.toHaveBeenCalled();
    expect(record.credentialRef).toBe("host-1");
    expect(db.updateHost).toHaveBeenCalledWith(record);
  });

  it("deletes the credential and the row", async () => {
    const db = fakeDatabase();
    const credentials = {
      set: vi.fn(async () => undefined),
      get: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
    };
    const repo = createHostsRepository(async () => db, credentials);
    await repo.deleteHost(host({ credentialRef: "host-1" }));
    expect(credentials.delete).toHaveBeenCalledWith("host-1");
    expect(db.deleteHost).toHaveBeenCalledWith("host-1");
  });

  it("resolves a connect request from the keyring", async () => {
    const credentials = {
      set: vi.fn(async () => undefined),
      get: vi.fn(async () => "dev-only-placeholder"),
      delete: vi.fn(async () => undefined),
    };
    const request = await resolveConnectRequest(host({ credentialRef: "host-1" }), credentials);
    expect(request).toEqual({
      host: "127.0.0.1",
      port: 2222,
      user: "vigilx",
      authKind: "password",
      secret: PLACEHOLDER,
      keyPath: null,
      proxyKind: null,
      proxyAddress: null,
      proxyPort: null,
      jumpHosts: [],
      acceptedHostKey: null,
    });
  });

  it("does not accept a changed host key implicitly", async () => {
    const credentials = { set: vi.fn(), get: vi.fn(async () => null), delete: vi.fn() };
    const request = await resolveConnectRequest(host({ credentialRef: null }), credentials);
    expect(request.acceptedHostKey).toBeNull();
  });

  it("clears every keyring credential and its SQLite reference", async () => {
    const db = fakeDatabase();
    db.listHosts = vi.fn(async () => [
      host({ id: "h1", credentialRef: "h1" }),
      host({ id: "h2", credentialRef: "h2" }),
      host({ id: "h3", authKind: "agent", credentialRef: null }),
    ]);
    const credentials = {
      set: vi.fn(),
      get: vi.fn(),
      delete: vi.fn(async (_key: string) => undefined),
    };
    const repo = createHostsRepository(async () => db, credentials);
    const result = await repo.clearAllCredentials();
    expect(result).toEqual({ deleted: 2, failed: [] });
    // 对每个 host.id 幂等删除（含 agent 主机），连孤儿一并清；只有带引用的计数并清引用。
    expect(vi.mocked(credentials.delete).mock.calls.map((call) => call[0])).toEqual(["h1", "h2", "h3"]);
    expect(vi.mocked(db.clearCredentialRef).mock.calls.map((call) => call[0])).toEqual(["h1", "h2"]);
  });

  it("keeps the SQLite reference when the keyring deletion fails", async () => {
    const db = fakeDatabase();
    db.listHosts = vi.fn(async () => [
      host({ id: "h1", name: "ok-host", credentialRef: "h1" }),
      host({ id: "h2", name: "bad-host", credentialRef: "h2" }),
    ]);
    const credentials = {
      set: vi.fn(),
      get: vi.fn(),
      delete: vi.fn(async (key: string) => {
        if (key === "h2") throw new Error("keyring locked");
      }),
    };
    const repo = createHostsRepository(async () => db, credentials);
    const result = await repo.clearAllCredentials();
    expect(result).toEqual({ deleted: 1, failed: ["bad-host"] });
    expect(db.clearCredentialRef).toHaveBeenCalledTimes(1);
    expect(db.clearCredentialRef).toHaveBeenCalledWith("h1");
  });

  it("still idempotently clears orphan keyring entries for hosts without a reference", async () => {
    const db = fakeDatabase();
    db.listHosts = vi.fn(async () => [host({ authKind: "agent", credentialRef: null })]);
    const credentials = { set: vi.fn(), get: vi.fn(), delete: vi.fn(async (_key: string) => undefined) };
    const repo = createHostsRepository(async () => db, credentials);
    expect(await repo.clearAllCredentials()).toEqual({ deleted: 0, failed: [] });
    // 切 agent 遗留的孤儿凭据也要被幂等清除，但不计入"已清除引用"数。
    expect(credentials.delete).toHaveBeenCalledWith("host-1");
    expect(db.clearCredentialRef).not.toHaveBeenCalled();
  });

  it("updateHost switching to agent deletes the old keyring credential (no orphan)", async () => {
    const db = fakeDatabase();
    const credentials = {
      set: vi.fn(async () => undefined),
      get: vi.fn(async () => null),
      delete: vi.fn(async (_key: string) => undefined),
    };
    const repo = createHostsRepository(async () => db, credentials);
    const record = host({ id: "h1", credentialRef: "h1" });
    await repo.updateHost({ ...record, authKind: "agent" }, null);
    expect(credentials.delete).toHaveBeenCalledWith("h1");
    expect(db.updateHost).toHaveBeenCalledWith(expect.objectContaining({ credentialRef: null }));
  });

  it("deleteHost keeps the row when the keyring deletion fails (no unreachable orphan)", async () => {
    const db = fakeDatabase();
    const credentials = {
      set: vi.fn(),
      get: vi.fn(),
      delete: vi.fn(async () => {
        throw new Error("keyring locked");
      }),
    };
    const repo = createHostsRepository(async () => db, credentials);
    await expect(repo.deleteHost(host({ credentialRef: "h1" }))).rejects.toThrow("keyring locked");
    expect(db.deleteHost).not.toHaveBeenCalled();
  });
});
