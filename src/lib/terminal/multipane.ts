/** 窗格布局（PRD-TERM-002）：嵌套分屏，至多 6 窗格；每层递归二分。 */
export const MAX_PANES = 6;

export interface Pane {
  /** 稳定 id，用于关闭/激活/广播目标。 */
  id: string;
  /** 会话名（shell N）。 */
  title: string;
  /** 会话 id（SSH session）；创建后为只读。 */
  sessionId: string;
}

export interface SplitNode {
  kind: "split";
  /** 分屏节点稳定 id（由目标窗格派生，递归更新时用于定位）。 */
  id: string;
  direction: "row" | "column";
  first: LayoutNode;
  second: LayoutNode;
  /** first 占比（0.25–0.75），可拖动分隔条调整。 */
  ratio: number;
}

export type LayoutNode = { kind: "pane"; paneId: string } | SplitNode;

export function newLayout(pane: Pane): LayoutNode {
  return { kind: "pane", paneId: pane.id };
}

export function listPaneIds(node: LayoutNode): string[] {
  if (node.kind === "pane") return [node.paneId];
  return [...listPaneIds(node.first), ...listPaneIds(node.second)];
}

export function paneCount(node: LayoutNode): number {
  return listPaneIds(node).length;
}

/** 在指定窗格右侧（direction=row）或下方（direction=column）新增窗格；超限返回 null。 */
export function splitPane(
  node: LayoutNode,
  targetPaneId: string,
  newPane: Pane,
  direction: SplitNode["direction"] = "row",
): LayoutNode | null {
  if (paneCount(node) >= MAX_PANES) return null;
  if (node.kind === "pane") {
    if (node.paneId !== targetPaneId) return null;
    return {
      kind: "split",
      id: `split-${targetPaneId}`,
      direction,
      first: { kind: "pane", paneId: targetPaneId },
      second: { kind: "pane", paneId: newPane.id },
      ratio: 0.5,
    };
  }
  const first = splitPane(node.first, targetPaneId, newPane, direction);
  if (first) return { ...node, first };
  const second = splitPane(node.second, targetPaneId, newPane, direction);
  if (second) return { ...node, second };
  return null;
}

/** 关闭窗格并收起其父 split；只剩 1 窗格时返回单 pane 节点。 */
export function removePane(node: LayoutNode, paneId: string): LayoutNode | null {
  if (node.kind === "pane") return node.paneId === paneId ? null : node;
  const first = removePane(node.first, paneId);
  const second = removePane(node.second, paneId);
  if (first && second) return { ...node, first, second };
  return first ?? second;
}

/** 是否还有其它窗格可关闭（不允许关闭最后一个）。 */
export function canClosePane(node: LayoutNode, paneId: string): boolean {
  return paneCount(node) > 1 && listPaneIds(node).includes(paneId);
}

/** 更新分隔条比例（越界被钳制到 0.25–0.75）。 */
export function setSplitRatio(node: LayoutNode, split: SplitNode, ratio: number): LayoutNode {
  if (node.kind === "split" && node.id === split.id) {
    return { ...node, ratio: Math.min(0.75, Math.max(0.25, ratio)) };
  }
  if (node.kind === "pane") return node;
  return {
    ...node,
    first: node.first === split ? node.first : setSplitRatio(node.first, split, ratio),
    second: node.second === split ? node.second : setSplitRatio(node.second, split, ratio),
  };
}

/** 分屏配置持久化（S5 schema 的 layout 字段；不含会话 id，重启后重新连接）。 */
export interface PersistedLayout {
  direction: SplitNode["direction"];
  paneCount: number;
}
