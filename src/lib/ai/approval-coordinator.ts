import type { ToolCall } from "../ipc/ai";
import type { ApprovalTicket } from "../ipc/bindings/ApprovalTicket";
import type { ApprovalLevel } from "../ipc/bindings/ApprovalLevel";
import { aiApprovalBegin, aiApprovalResolve } from "../ipc/ai";
import { classifyAiToolCall, type AiApprovalContext, type AiApprovalSettings, type ApprovalDecisionInput } from "./approval";
import type { ToolSpec } from "../ipc/bindings/ToolSpec";
import { getErrorCode } from "../ipc/errors";

export interface ApprovalCoordinatorDeps {
  specs: () => ToolSpec[];
  settings: () => AiApprovalSettings;
  /** 当前会话关联的主机名（审批卡展示 + 危险级二次确认输入）。 */
  hostOf: (call: ToolCall) => string;
  begin?: typeof aiApprovalBegin;
  resolve?: typeof aiApprovalResolve;
}

export interface PendingApproval {
  context: AiApprovalContext;
  resolve: (decision: ApprovalDecisionInput) => void;
}

/**
 * 后端审批闸门前端协调器（ADR-0008）：分级在前端（复用 dangerous.ts），
 * 凭据由 Rust 签发；审批卡只展示和提交决议，不自己决定放行。
 */
export function createApprovalCoordinator(deps: ApprovalCoordinatorDeps) {
  const begin = deps.begin ?? aiApprovalBegin;
  const resolveIpc = deps.resolve ?? aiApprovalResolve;
  const pending = new Map<string, PendingApproval>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pending: (): PendingApproval[] => [...pending.values()],
    /**
     * 对话循环调用：只读直接放行（null=无需凭据）；审批类创建票据并等待用户决议。
     * 返回后端票据 id；拒绝 / 过期 / 失败返回 null。
     */
    async request(call: ToolCall): Promise<string | null> {
      const { level, logicalName, command } = classifyAiToolCall(deps.specs(), call, deps.settings());
      const host = deps.hostOf(call);
      if (level === "readonly") return null;
      let ticket: ApprovalTicket;
      try {
        ticket = await begin(call, level as ApprovalLevel, [host]);
      } catch (error) {
        if (getErrorCode(error) === "ai.approval_denied") return null;
        throw error;
      }
      if (ticket.status === "approved") return ticket.id;
      return new Promise<string | null>((done) => {
        const context: AiApprovalContext = { id: ticket.id, logicalName: logicalName ?? call.name, level, command, hosts: [host] };
        pending.set(ticket.id, {
          context,
          resolve: (decision) => {
            pending.delete(ticket.id);
            notify();
            void resolveIpc({ ...decision, id: ticket.id }).then(
              () => done(decision.approved ? ticket.id : null),
              () => done(null),
            );
          },
        });
        notify();
      });
    },
    resolve(id: string, decision: ApprovalDecisionInput): void {
      pending.get(id)?.resolve(decision);
    },
  };
}
