import type { SshConfigEntry } from "../ipc/ssh-config";
import type { HostInput } from "./model";

export interface ImportOutcome {
  inputs: HostInput[];
  skipped: string[];
}

/** SSH config 条目 → 新建主机输入；缺 User / 带 ProxyJump 的条目跳过（S1b-2 支持）。 */
export function mapSshConfigEntries(entries: SshConfigEntry[]): ImportOutcome {
  const inputs: HostInput[] = [];
  const skipped: string[] = [];
  for (const entry of entries) {
    if (entry.proxyJump) {
      skipped.push(`${entry.host}（跳板 ${entry.proxyJump}）`);
      continue;
    }
    if (!entry.user) {
      skipped.push(`${entry.host}（缺少 User）`);
      continue;
    }
    inputs.push({
      groupId: null,
      name: entry.host,
      address: entry.hostname ?? entry.host,
      port: entry.port ?? 22,
      user: entry.user,
      authKind: entry.identityFile ? "key" : "agent",
      secret: null,
      keyPath: entry.identityFile,
      jumpHostId: null,
      proxyKind: null,
      proxyAddress: null,
      proxyPort: null,
    });
  }
  return { inputs, skipped };
}
