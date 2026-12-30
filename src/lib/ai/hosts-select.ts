import type { HostRecord } from "../hosts/model";

/**
 * AI 工具 `hosts.select`（SPEC-0006 §3.3）的 UI 侧执行：
 * 按名称 / 地址模糊匹配已保存主机，返回精简 JSON 列表。
 * 永远从调用方传入的主机列表过滤（不直连 DB）——组件不直连 Tauri 红线由调用方保证。
 */
export interface SelectedHost {
  id: string;
  name: string;
  address: string;
  user: string;
}

export function selectHosts(hosts: HostRecord[], query?: string): SelectedHost[] {
  const needle = query?.trim().toLowerCase();
  const matched = needle
    ? hosts.filter((host) =>
        [host.name, host.address].some((field) => field.toLowerCase().includes(needle)),
      )
    : hosts;
  return matched.slice(0, 32).map((host) => ({
    id: host.id,
    name: host.name,
    address: host.address,
    user: host.user,
  }));
}
