import { aiDatabase, type AiDatabase } from "../ipc/ai-db";

type ProviderDatabase = Pick<AiDatabase, "listProviders" | "upsertProvider" | "deleteProvider">;
import { deleteCredential, getCredential, setCredential } from "../ipc/credentials";
import { aiTestConnection } from "../ipc/ai";
import type { AiProvider, AiProviderInput } from "./model";

export interface ProviderCredentials {
  set(key: string, secret: string): Promise<void>;
  get(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
}

const defaultCredentials: ProviderCredentials = {
  set: setCredential,
  get: getCredential,
  delete: deleteCredential,
};

export const providerCredentialKey = (id: string) => `ai:${id}`;

export interface ProvidersService {
  list(): Promise<AiProvider[]>;
  /** 新建 / 编辑：密钥进 keyring，行内无密钥；编辑留空保留原密钥。 */
  save(input: AiProviderInput, existingId?: string): Promise<AiProvider>;
  remove(id: string): Promise<void>;
  /** 测试连接：编辑未改密钥时从 keyring 取。 */
  test(id: string): Promise<string[]>;
  testDraft(input: AiProviderInput, existingId?: string): Promise<string[]>;
}

export function createProvidersService(
  database: () => Promise<ProviderDatabase> = aiDatabase,
  credentials: ProviderCredentials = defaultCredentials,
  testConnection: typeof aiTestConnection = aiTestConnection,
): ProvidersService {
  return {
    async list() {
      return (await database()).listProviders();
    },
    async save(input, existingId) {
      const id = existingId ?? crypto.randomUUID();
      const apiKey = input.apiKey.trim();
      if (apiKey) {
        await credentials.set(providerCredentialKey(id), apiKey);
      } else if (!existingId) {
        throw new Error("ai.error.apiKeyRequired");
      }
      const provider: AiProvider = {
        id,
        name: input.name.trim(),
        protocol: input.protocol,
        baseUrl: input.baseUrl.trim(),
        model: input.model.trim(),
      };
      try {
        await (await database()).upsertProvider(provider);
      } catch (error) {
        // 新建时行写入失败：回滚刚写入的 keyring 条目，避免不可达孤儿（lessons：凭据引用一致性）。
        if (!existingId && apiKey) {
          await credentials.delete(providerCredentialKey(id)).catch(() => undefined);
        }
        throw error;
      }
      return provider;
    },
    async remove(id) {
      await credentials.delete(providerCredentialKey(id));
      await (await database()).deleteProvider(id);
    },
    async test(id) {
      const provider = (await (await database()).listProviders()).find((entry) => entry.id === id);
      if (!provider) throw new Error("ai.error.providerNotFound");
      const key = await credentials.get(providerCredentialKey(id));
      if (!key) throw new Error("ai.error.apiKeyRequired");
      return testConnection(provider.protocol, provider.baseUrl, key);
    },
    async testDraft(input, existingId) {
      let key = input.apiKey.trim();
      if (!key && existingId) {
        key = (await credentials.get(providerCredentialKey(existingId))) ?? "";
      }
      if (!key.trim()) throw new Error("ai.error.apiKeyRequired");
      return testConnection(input.protocol, input.baseUrl.trim(), key);
    },
  };
}

export const providersService: ProvidersService = createProvidersService();
