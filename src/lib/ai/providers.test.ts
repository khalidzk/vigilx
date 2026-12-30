import { describe, expect, it, vi } from "vitest";
import { createProvidersService, providerCredentialKey } from "./providers";
import type { AiProvider, AiProviderInput } from "./model";

const KEY = "dev-only-placeholder";

function fakeDatabase() {
  return {
    listProviders: vi.fn(async (): Promise<AiProvider[]> => []),
    upsertProvider: vi.fn(async (_provider: AiProvider) => undefined),
    deleteProvider: vi.fn(async (_id: string) => undefined),
  };
}

function fakeCredentials() {
  return {
    set: vi.fn(async (_key: string, _secret: string) => undefined),
    get: vi.fn(async () => null as string | null),
    delete: vi.fn(async (_key: string) => undefined),
  };
}

const input: AiProviderInput = {
  name: " 主供应商 ",
  protocol: "openai",
  baseUrl: " https://api.example.com/v1 ",
  model: " gpt-4o ",
  apiKey: KEY,
};

describe("providers service", () => {
  it("saves the key to the keyring and the row without any secret", async () => {
    const db = fakeDatabase();
    const credentials = fakeCredentials();
    const service = createProvidersService(async () => db, credentials);
    const provider = await service.save(input);
    expect(credentials.set).toHaveBeenCalledWith(providerCredentialKey(provider.id), "dev-only-placeholder");
    const row = db.upsertProvider.mock.calls[0][0];
    expect(JSON.stringify(row)).not.toContain("dev-only-placeholder");
    expect(row).toEqual({ ...provider, name: "主供应商", baseUrl: "https://api.example.com/v1", model: "gpt-4o" });
  });

  it("rejects a new provider without an api key before touching storage", async () => {
    const db = fakeDatabase();
    const credentials = fakeCredentials();
    const service = createProvidersService(async () => db, credentials);
    await expect(service.save({ ...input, apiKey: " " })).rejects.toThrow("ai.error.apiKeyRequired");
    expect(credentials.set).not.toHaveBeenCalled();
    expect(db.upsertProvider).not.toHaveBeenCalled();
  });

  it("editing with a blank key keeps the stored keyring entry", async () => {
    const db = fakeDatabase();
    const credentials = fakeCredentials();
    const service = createProvidersService(async () => db, credentials);
    await service.save({ ...input, apiKey: "" }, "p1");
    expect(credentials.set).not.toHaveBeenCalled();
    expect(db.upsertProvider).toHaveBeenCalledWith(expect.objectContaining({ id: "p1" }));
  });

  it("remove deletes the keyring entry and the row", async () => {
    const db = fakeDatabase();
    const credentials = fakeCredentials();
    const service = createProvidersService(async () => db, credentials);
    await service.remove("p1");
    expect(credentials.delete).toHaveBeenCalledWith("ai:p1");
    expect(db.deleteProvider).toHaveBeenCalledWith("p1");
  });

  it("test loads the stored key from the keyring, never from the row", async () => {
    const db = fakeDatabase();
    db.listProviders.mockResolvedValue([
      { id: "p1", name: "n", protocol: "openai", baseUrl: "https://x", model: "m" },
    ]);
    const credentials = fakeCredentials();
    credentials.get.mockResolvedValue("stored-key");
    const testConnection = vi.fn(async () => ["gpt-4o"]);
    const service = createProvidersService(async () => db, credentials, testConnection);
    expect(await service.test("p1")).toEqual(["gpt-4o"]);
    expect(credentials.get).toHaveBeenCalledWith("ai:p1");
    expect(testConnection).toHaveBeenCalledWith("openai", "https://x", "stored-key");
  });

  it("test fails closed when the keyring has no key", async () => {
    const db = fakeDatabase();
    db.listProviders.mockResolvedValue([
      { id: "p1", name: "n", protocol: "openai", baseUrl: "https://x", model: "m" },
    ]);
    const service = createProvidersService(async () => db, fakeCredentials(), vi.fn());
    await expect(service.test("p1")).rejects.toThrow("ai.error.apiKeyRequired");
  });

  it("testDraft falls back to the stored key when editing without retyping", async () => {
    const credentials = fakeCredentials();
    credentials.get.mockResolvedValue("stored-key");
    const testConnection = vi.fn(async () => []);
    const service = createProvidersService(async () => fakeDatabase(), credentials, testConnection);
    await service.testDraft({ ...input, apiKey: "" }, "p1");
    expect(testConnection).toHaveBeenCalledWith("openai", "https://api.example.com/v1", "stored-key");
  });

  it("trims the api key before storing it", async () => {
    const credentials = fakeCredentials();
    const service = createProvidersService(async () => fakeDatabase(), credentials);
    const provider = await service.save({ ...input, apiKey: `  ${KEY}  ` });
    expect(credentials.set).toHaveBeenCalledWith(providerCredentialKey(provider.id), "dev-only-placeholder");
  });

  it("rolls back the keyring entry when the row insert fails for a new provider", async () => {
    const db = fakeDatabase();
    db.upsertProvider.mockRejectedValue(new Error("disk full"));
    const credentials = fakeCredentials();
    const service = createProvidersService(async () => db, credentials);
    await expect(service.save(input)).rejects.toThrow("disk full");
    const key = vi.mocked(credentials.set).mock.calls[0][0];
    expect(credentials.delete).toHaveBeenCalledWith(key);
  });
});
