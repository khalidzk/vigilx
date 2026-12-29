import type { HostFacts } from "../ipc/facts";

export interface FactsPrompt {
  text: string;
  truncated: boolean;
}

/**
 * 压缩主机事实为 AI 系统提示片段（SPEC-0006 §3.2）。
 * 超预算按信息价值递减裁剪：先丢 users / failedUnits，再丢 runtimes / mounts，
 * 身份与资源核心永远保留；truncated 如实标记，不静默截断。
 * maxChars 是 token 预算的字符代理；核心本身超预算时硬切可能产生不完整 JSON，
 * 以 truncated=true 如实标记（消费方不得把截断文本当完整 JSON 解析）。
 */
export function serializeFactsForPrompt(facts: HostFacts, maxChars = 1200): FactsPrompt {
  const core = {
    os: facts.osPretty !== "unknown" ? facts.osPretty : `${facts.osId} ${facts.osVersion}`.trim(),
    kernel: facts.kernel,
    arch: facts.arch,
    virt: facts.virt,
    cpu: `${facts.cpuModel} x${facts.cpuCores}`,
    memBytes: facts.memTotalBytes,
    init: facts.init,
    pkg: facts.pkgManager,
    uptimeSeconds: facts.uptimeSeconds,
  };
  const optional: Array<[string, unknown]> = [
    ["runtimes", facts.runtimes.filter((runtime) => runtime.version).map((runtime) => `${runtime.name}@${runtime.version}`)],
    ["ports", facts.ports.map((entry) => `${entry.port}/${entry.process}`)],
    ["addresses", facts.addresses],
    ["mounts", facts.mounts],
    ["riskyUnits", facts.riskyUnits],
    ["failedUnits", facts.failedUnits],
    ["users", facts.users],
  ];
  if (facts.cronCount !== null) core["cronCount" as keyof typeof core] = facts.cronCount as never;
  if (facts.degraded.length > 0) core["degraded" as keyof typeof core] = facts.degraded.join(",") as never;

  const build = (entries: Array<[string, unknown]>) => {
    const payload: Record<string, unknown> = { ...core };
    for (const [key, value] of entries) {
      if (Array.isArray(value) && value.length === 0) continue;
      payload[key] = value;
    }
    return JSON.stringify(payload);
  };

  let kept = [...optional];
  let text = build(kept);
  let truncated = false;
  while (text.length > maxChars && kept.length > 0) {
    kept = kept.slice(0, -1);
    truncated = true;
    text = build(kept);
  }
  if (text.length > maxChars) {
    // 核心本身超预算：如实截断并标记（不伪造完整性）。
    truncated = true;
    text = text.slice(0, maxChars);
  }
  return { text, truncated };
}
