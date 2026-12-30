import { invokeCommand } from "./client";
import type { HostFacts } from "./bindings/HostFacts";

export type { HostFacts };
export type { RuntimeInfo } from "./bindings/RuntimeInfo";

/** 一次 exec 采集主机事实并缓存（SPEC-0006 §3.2）。 */
export function collectHostFacts(sessionId: string): Promise<HostFacts> {
  return invokeCommand<HostFacts>("collect_host_facts", { sessionId });
}

/** 读取缓存；未采集返回 null。 */
export function getHostFacts(sessionId: string): Promise<HostFacts | null> {
  return invokeCommand<HostFacts | null>("get_host_facts", { sessionId });
}
