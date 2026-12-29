import { hostDatabase, type HostsDatabase } from "../ipc/hosts-db";
import {
  deleteCredential,
  getCredential,
  setCredential,
} from "../ipc/credentials";
import type { ConnectRequest } from "../ipc/ssh";
import type { HostGroup, HostRecord } from "./model";
import type { ConnectHop } from "../ipc/bindings/ConnectHop";

export interface HostsRepository {
  listGroups(): Promise<HostGroup[]>;
  listHosts(): Promise<HostRecord[]>;
  createGroup(name: string): Promise<HostGroup>;
  renameGroup(id: string, name: string): Promise<void>;
  deleteGroup(id: string): Promise<void>;
  createHost(record: HostRecord, secret: string): Promise<void>;
  updateHost(record: HostRecord, secret: string | null): Promise<void>;
  deleteHost(record: HostRecord): Promise<void>;
  /** 清除全部凭据：keyring 删除失败的主机保留引用，不产生“记录在但凭据已丢”。 */
  clearAllCredentials(): Promise<{ deleted: number; failed: string[] }>;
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
        // 切到 agent 不再用凭据：删旧 keyring 条目，避免"凭据在、引用丢"的孤儿。
        await credentials.delete(record.id).catch(() => undefined);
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
        // keyring 删除失败则抛出、不删行，避免"主机已删、凭据成不可达孤儿"。
        await credentials.delete(record.credentialRef);
      }
      await db.deleteHost(record.id);
    },
    async clearAllCredentials() {
      const db = await database();
      const hosts = await db.listHosts();
      let deleted = 0;
      const failed: string[] = [];
      for (const record of hosts) {
        try {
          // 对每个 host.id 幂等删除（Rust 侧 NoEntry 视为成功），连切 agent 遗留的孤儿一并清掉。
          await credentials.delete(record.id);
          if (record.credentialRef) {
            await db.clearCredentialRef(record.id);
            deleted += 1;
          }
        } catch {
          failed.push(record.name);
        }
      }
      return { deleted, failed };
    },
  };
}

export const hostRepository: HostsRepository = createHostsRepository();

/** 由保存的主机构造连接请求（密码 / 口令从 keyring 取，不入日志）。 */
export async function resolveConnectRequest(
  record: HostRecord,
  credentials: CredentialAccess = defaultCredentials,
  hosts: HostRecord[] = [],
): Promise<ConnectRequest> {
  const byId = new Map(hosts.map((host) => [host.id, host]));
  const jumpHosts: ConnectHop[] = [];
  const seen = new Set<string>([record.id]);
  let jumpId = record.jumpHostId;
  while (jumpId && !seen.has(jumpId)) {
    const hop = byId.get(jumpId);
    if (!hop) break;
    seen.add(jumpId);
    const hopSecret = hop.credentialRef ? await credentials.get(hop.credentialRef) : null;
    if (hop.credentialRef && hopSecret === null) {
      throw new Error("credential.missing");
    }
    jumpHosts.push({
      host: hop.address,
      port: hop.port,
      user: hop.user,
      authKind: hop.authKind,
      secret: hopSecret ?? "",
      keyPath: hop.keyPath,
    });
    jumpId = hop.jumpHostId;
  }
  // 从目标回溯得到的是"离目标最近 → 离客户端最近"，Rust 需要相反顺序。
  jumpHosts.reverse();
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
    proxyKind: record.proxyKind,
    proxyAddress: record.proxyAddress,
    proxyPort: record.proxyPort,
    jumpHosts,
    acceptedHostKey: null,
  };
}
