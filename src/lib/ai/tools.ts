import type { ToolSpec } from "../ipc/bindings/ToolSpec";

/** 工具执行位置：host = Rust 执行器；ui = 前端本地（屏幕缓冲 / 主机树）。 */
export type ToolSide = "host" | "ui";

const UI_SIDE_TOOLS: ReadonlySet<string> = new Set(["terminal.screen.read", "hosts.select"]);

export function toolSide(name: string): ToolSide {
  return UI_SIDE_TOOLS.has(name) ? "ui" : "host";
}

/** 审批类工具在 S4 审批接线前一律 fail closed（Rust 侧同样拒绝）。 */
export function requiresApproval(spec: ToolSpec): boolean {
  return spec.risk === "approval";
}
