import { getErrorCode } from "../ipc/errors";
import type { ToolCall, ToolOutcome } from "../ipc/ai";

export interface MatrixTarget {
  hostId: string;
  hostname: string;
  sessionId: string;
}

export type MatrixStatus = "success" | "error" | "denied";

export interface MatrixResult {
  hostId: string;
  hostname: string;
  status: MatrixStatus;
  output: string;
  exitCode: number | null;
  durationMs: number | null;
  errorCode?: string;
  /** 与第一台成功主机的输出不同（差异高亮）。 */
  differs?: boolean;
}

export interface MatrixDeps {
  /** 计划级审批：一次审批覆盖全部调用（ADR-0008 §5）；返回 null = 拒绝 / 过期。 */
  approvePlan: (calls: ToolCall[]) => Promise<string | null>;
  execute: (call: ToolCall, approvalId?: string) => Promise<ToolOutcome>;
  maxConcurrent: number;
}

/**
 * 多机矩阵执行器（SPEC-0006 §3.4 最小可用版）：
 * 每台主机独立审批（复用现有单调用闸门），并发上限从 settings 读取。
 * 结果按目标顺序返回（不是完成顺序）。
 */
export async function runMatrix(
  deps: MatrixDeps,
  template: ToolCall,
  targets: MatrixTarget[],
): Promise<MatrixResult[]> {
  const builtCalls = targets.map((target) => ({
    target,
    call: {
      id: crypto.randomUUID(),
      name: template.name,
      arguments: { ...template.arguments, sessionId: target.sessionId },
    } as ToolCall,
  }));
  const approvalId = await deps.approvePlan(builtCalls.map((entry) => entry.call));
  if (!approvalId) {
    return targets.map((target) => ({
      hostId: target.hostId,
      hostname: target.hostname,
      status: "denied" as const,
      output: "ai.approval_denied",
      exitCode: null,
      durationMs: null,
    }));
  }

  const results = new Map<string, MatrixResult>();
  const queue = [...targets];
  const max = Math.max(1, Math.min(16, deps.maxConcurrent));

  const worker = async () => {
    while (queue.length > 0) {
      const target = queue.shift();
      if (!target) break;
      const entry = builtCalls.find((candidate) => candidate.target.hostId === target.hostId)!;
      try {
        const outcome = await deps.execute(entry.call, approvalId);
        results.set(target.hostId, {
          hostId: target.hostId,
          hostname: target.hostname,
          status: "success",
          output: outcome.output,
          exitCode: outcome.exitCode,
          durationMs: outcome.durationMs,
        });
      } catch (error) {
        results.set(target.hostId, {
          hostId: target.hostId,
          hostname: target.hostname,
          status: "error",
          output: "",
          exitCode: null,
          durationMs: null,
          errorCode: getErrorCode(error) ?? "internal.failed",
        });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(max, targets.length) }, worker));
  const ordered = targets.map((target) => results.get(target.hostId)!);
  const baseline = ordered.find((result) => result.status === "success")?.output;
  if (baseline !== undefined) {
    for (const result of ordered) {
      if (result.status === "success") result.differs = result.output !== baseline;
    }
  }
  return ordered;
}
