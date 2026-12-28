import { describe, expect, it } from "vitest";
import { canClosePane, listPaneIds, newLayout, paneCount, removePane, setSplitRatio, splitPane, MAX_PANES, type Pane } from "./multipane";

const pane = (id: string): Pane => ({ id, title: `shell ${id}`, sessionId: `s-${id}` });

describe("multipane layout", () => {
  it("splits into a row and lists panes left-to-right", () => {
    let layout = newLayout(pane("a"));
    layout = splitPane(layout!, "a", pane("b"), "row")!;
    layout = splitPane(layout, "b", pane("c"), "column")!;
    expect(paneCount(layout)).toBe(3);
    expect(listPaneIds(layout)).toEqual(["a", "b", "c"]);
    expect(layout.kind).toBe("split");
  });

  it("refuses to split beyond the six-pane limit", () => {
    let layout = newLayout(pane("0"));
    for (let index = 1; index < MAX_PANES; index += 1) {
      const target = listPaneIds(layout).at(-1)!;
      layout = splitPane(layout, target, pane(`p${index}`), "row")!;
    }
    expect(paneCount(layout)).toBe(MAX_PANES);
    const target = listPaneIds(layout).at(-1)!;
    expect(splitPane(layout, target, pane("extra"), "row")).toBeNull();
  });

  it("removes a pane and collapses its parent split", () => {
    let layout = splitPane(newLayout(pane("a"))!, "a", pane("b"), "row")!;
    expect(canClosePane(layout, "a")).toBe(true);
    layout = removePane(layout, "a")!;
    expect(layout).toEqual({ kind: "pane", paneId: "b" });
    expect(canClosePane(layout, "b")).toBe(false);
    expect(removePane(layout, "b")).toBeNull();
  });

  it("clamps split ratios to 0.25–0.75", () => {
    let layout = splitPane(newLayout(pane("a"))!, "a", pane("b"), "row")!;
    if (layout.kind !== "split") throw new Error("expected split");
    const split = layout;
    layout = setSplitRatio(layout, split, 0.9);
    expect(layout.kind === "split" && layout.ratio).toBe(0.75);
    layout = setSplitRatio(layout, split, 0.1);
    expect(layout.kind === "split" && layout.ratio).toBe(0.25);
  });
});
