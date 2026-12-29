import type { HostGroup, HostRecord } from "../../src/lib/hosts/model";

export const HOSTS_DATABASE_URL = "sqlite:vigilx.db";

const group: HostGroup = { id: "g1", name: "prod", parentId: null, sortOrder: 0 };
const host: HostRecord = {
  id: "h1",
  groupId: "g1",
  name: "dev-box",
  address: "127.0.0.1",
  port: 2222,
  user: "vigilx",
  authKind: "password",
  credentialRef: "h1",
  keyPath: null,
  jumpHostId: null,
  proxyKind: null,
  proxyAddress: null,
  proxyPort: null,
  sortOrder: 0,
};

/** 浏览器 E2E 用内存主机库（VITE_E2E=1 时由 Vite alias 替换真实 SQLite 入口）。 */
export async function hostDatabase() {
  return {
    async listGroups() {
      return [group];
    },
    async listHosts() {
      return [host];
    },
    async createGroup() {},
    async renameGroup() {},
    async deleteGroup() {},
    async createHost() {},
    async updateHost() {},
    async deleteHost() {},
    async clearCredentialRef() {},
  };
}
