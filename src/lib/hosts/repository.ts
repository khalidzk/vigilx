import { hostDatabase, type HostsDatabase } from "../ipc/hosts-db";
import {
  deleteCredential,
  getCredential,
  setCredential,
} from "../ipc/credentials";
import type { ConnectRequest } from "../ipc/ssh";
import type { HostGroup, HostRecord } from "./model";

export interface HostsRepository {
  listGroups(): Promise<HostGroup[]>;
  listHosts(): Promise<HostRecord[]>;
  createGroup(name: string): Promise<HostGroup>;
  renameGroup(id: string, name: string): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  createHost(record: HostRecord, secret: string): Promise<void>;
  updateHost(record: HostRecord, secret: string | null): Promise<void>;
  deleteHost(record: HostRecord): Promise<void>;
}

export interface CredentialAccess {
  set(key: string, secret: string): Promise<void>;
  get(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
}

export const defaultCredentials: CredentialAccess = {
  set: setCredential,
  get: getCredential,
  delete: deleteCredential,
};

export function createHostsRepository(
  database: () => Promise<HostsDatabase> = hostDatabase,
  credentials: CredentialAccess = defaultCredentials,
): HostsRepository {
  return {
    async listGroups() {
      return (await database()).listGroups();
    },
    async listHosts() {
      return (await database()).listHosts();
    },
    async createGroup(name) {
      const db = await database();
      const group: HostGroup = {
        id: crypto.randomUUID(),
        name,
        parentId: null,
        sortOrder: 0,
      };
      await db.createGroup(group);
      return group;
    },
    async renameGroup(id, name) {
      (await database()).renameGroup(id, name);
    },
    async deleteGroup(id) {
      (await database()).deleteGroup(id);
    },
    /** 新建主机：password 必填写入 keyring；key 可无口令；agent 不用凭据。 */
    async createHost(record, secret) {
      const db = await database();
      if (record.authKind === "agent") {
        record.credentialRef = null;
      } else if (secret.trim()) {
        await credentials.set(record.id, secret);
        record.credentialRef = record.id;
      } else if (record.authKind === "key") {
        record.credentialRef = null;
      } else {
        throw new Error("hosts.error.secretRequired");
      }
      await db.createHost(record);
    },
    /** 编辑主机；secret 为 null 表示保留原凭据。 */
    async updateHost(record, secret) {
      const db = await database();
      if (record.authKind === "agent") {
        record.credentialRef = null;
      } else if (secret !== null && secret.trim()) {
        await credentials.set(record.id, secret);
        record.credentialRef = record.id;
      } else if (!record.credentialRef && record.authKind === "key") {
        record.credentialRef = record.id;
      }
      await db.updateHost(record);
    },
    async deleteHost(record) {
      const db = await database();
      if (record.credentialRef) {
        await credentials.delete(record.credentialRef).catch(() => undefined);
      }
      await db.deleteHost(record.id);
    },
  };
}

export const hostRepository: HostsRepository = createHostsRepository();

/** 由保存的主机构造连接请求（密码 / 口令从 keyring 取，不入日志）。 */
export async function resolveConnectRequest(
  record: HostRecord,
  credentials: CredentialAccess = defaultCredentials,
): Promise<ConnectRequest> {
  const secret =
    record.credentialRef
      ? await credentials.get(record.credentialRef)
      : null;
  if (record.credentialRef && secret === null) {
    throw new Error("credential.missing");
  }
  return {
    host: record.address,
    port: record.port,
    user: record.user,
    authKind: record.authKind,
    secret: secret ?? "",
    keyPath: record.keyPath,
  };
}
