import type { AuthKind, HostGroup, HostRecord, ProxyKind } from "../hosts/model";

/** tauri-plugin-sql 的最小执行面（便于测试注入）。 */
export interface SqlExecutor {
  select<T = unknown>(query: string, bindValues?: unknown[]): Promise<T[]>;
  execute(query: string, bindValues?: unknown[]): Promise<{ rowsAffected: number }>;
}

interface GroupRow {
  id: string;
  name: string;
  parent_id: string | null;
  sort_order: number;
}

interface HostRow {
  id: string;
  group_id: string | null;
  name: string;
  address: string;
  port: number;
  user: string;
  auth_kind: string;
  credential_ref: string | null;
  key_path: string | null;
  jump_host_id: string | null;
  proxy_kind: string | null;
  proxy_address: string | null;
  proxy_port: number | null;
  sort_order: number;
}

/** 必须与 `src-tauri/src/storage.rs` 的 DATABASE_URL 一致。 */
export const HOSTS_DATABASE_URL = "sqlite:vigilx.db";

export function mapGroupRow(row: GroupRow): HostGroup {
  return { id: row.id, name: row.name, parentId: row.parent_id, sortOrder: row.sort_order };
}

export function mapHostRow(row: HostRow): HostRecord {
  return {
    id: row.id,
    groupId: row.group_id,
    name: row.name,
    address: row.address,
    port: row.port,
    user: row.user,
    authKind: row.auth_kind as AuthKind,
    credentialRef: row.credential_ref,
    keyPath: row.key_path,
    jumpHostId: row.jump_host_id,
    proxyKind: (row.proxy_kind as ProxyKind | null) ?? null,
    proxyAddress: row.proxy_address,
    proxyPort: row.proxy_port,
    sortOrder: row.sort_order,
  };
}

export function createHostDatabase(executor: SqlExecutor) {
  return {
    async listGroups(): Promise<HostGroup[]> {
      const rows = await executor.select<GroupRow>(
        "SELECT id, name, parent_id, sort_order FROM groups ORDER BY sort_order, name",
      );
      return rows.map(mapGroupRow);
    },
    async listHosts(): Promise<HostRecord[]> {
      const rows = await executor.select<HostRow>(
        "SELECT id, group_id, name, address, port, user, auth_kind, credential_ref, key_path, jump_host_id, proxy_kind, proxy_address, proxy_port, sort_order FROM hosts ORDER BY sort_order, name",
      );
      return rows.map(mapHostRow);
    },
    async createGroup(group: HostGroup): Promise<void> {
      await executor.execute(
        "INSERT INTO groups (id, name, parent_id, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
        [group.id, group.name, group.parentId, group.sortOrder, new Date().toISOString()],
      );
    },
    async renameGroup(id: string, name: string): Promise<void> {
      await executor.execute("UPDATE groups SET name = ? WHERE id = ?", [name, id]);
    },
    async deleteGroup(id: string): Promise<void> {
      await executor.execute("DELETE FROM groups WHERE id = ?", [id]);
    },
    async createHost(record: HostRecord): Promise<void> {
      await executor.execute(
        "INSERT INTO hosts (id, group_id, name, address, port, user, auth_kind, credential_ref, key_path, jump_host_id, proxy_kind, proxy_address, proxy_port, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          record.id, record.groupId, record.name, record.address, record.port, record.user,
          record.authKind, record.credentialRef, record.keyPath, record.jumpHostId,
          record.proxyKind, record.proxyAddress, record.proxyPort, record.sortOrder,
          new Date().toISOString(), new Date().toISOString(),
        ],
      );
    },
    async updateHost(record: HostRecord): Promise<void> {
      await executor.execute(
        "UPDATE hosts SET group_id = ?, name = ?, address = ?, port = ?, user = ?, auth_kind = ?, credential_ref = ?, key_path = ?, jump_host_id = ?, proxy_kind = ?, proxy_address = ?, proxy_port = ?, sort_order = ?, updated_at = ? WHERE id = ?",
        [
          record.groupId, record.name, record.address, record.port, record.user,
          record.authKind, record.credentialRef, record.keyPath, record.jumpHostId,
          record.proxyKind, record.proxyAddress, record.proxyPort, record.sortOrder,
          new Date().toISOString(), record.id,
        ],
      );
    },
    async deleteHost(id: string): Promise<void> {
      await executor.execute("DELETE FROM hosts WHERE id = ?", [id]);
    },
  };
}

export type HostsDatabase = ReturnType<typeof createHostDatabase>;

let executorPromise: Promise<SqlExecutor> | null = null;

/** 生产入口：动态加载 tauri-plugin-sql（懒加载，浏览器 E2E / 测试中可 mock）。 */
export async function hostDatabase(): Promise<HostsDatabase> {
  executorPromise ??= (async () => {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    return (await Database.load(HOSTS_DATABASE_URL)) as unknown as SqlExecutor;
  })();
  return createHostDatabase(await executorPromise);
}
