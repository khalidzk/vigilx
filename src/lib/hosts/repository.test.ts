import { describe, expect, it, vi } from "vitest";
import type { HostRecord } from "./model";
import { createHostsRepository, resolveConnectRequest } from "./repository";

const PLACEHOLDER = "dev-only-placeholder";

function fakeDatabase() {
  return {
    listGroups: vi.fn(async () => []),
    listHosts: vi.fn(async () => []),
    createGroup: vi.fn(async () => undefined),
    renameGroup: vi.fn(async () => undefined),
    deleteGroup: vi.fn(async () => undefined),
    createHost: vi.fn(async () => undefined),
    updateHost: vi.fn(async () => undefined),
    deleteHost: vi.fn(async () => undefined),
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
});
