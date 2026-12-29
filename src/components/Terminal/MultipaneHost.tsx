import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import {
  canClosePane,
  listPaneIds,
  newLayout,
  removePane,
  setSplitRatio,
  splitPane,
  type LayoutNode,
  type Pane,
  type SplitNode,
} from "../../lib/terminal/multipane";
import TerminalPane from "./TerminalPane";
import { createSshTerminalBackend, type TerminalBackend } from "../../lib/terminal/backend";
import { isDangerousCommand } from "../../lib/terminal/dangerous";

export interface MultipaneHostProps {
  sessionId?: string;
  backend?: TerminalBackend;
  onClosed?: () => void;
}

/** 多会话分屏容器（PRD-TERM-002）：两级结构 + 嵌套分屏（≤6）+ 独立关闭。 */
const MultipaneHost: Component<MultipaneHostProps> = (props) => {
  const { t } = useI18n();
  const firstPane: Pane = { id: "pane-1", title: "shell 1", sessionId: props.sessionId ?? "" };
  const [paneSessions, setPaneSessions] = createSignal<Record<string, string>>({ [firstPane.id]: firstPane.sessionId });
  const [layout, setLayout] = createSignal<LayoutNode>(newLayout(firstPane));
  const [activePaneId, setActivePaneId] = createSignal(firstPane.id);
  const [paneIndex, setPaneIndex] = createSignal(1);
  const [confirmClose, setConfirmClose] = createSignal<string | null>(null);
  createEffect(
    () => props.backend,
    (backend) => {
      let unlisten: (() => void) | undefined;
      let disposed = false;
      void (backend ?? createSshTerminalBackend()).onPtyClosed(() => props.onClosed?.()).then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
      return () => {
        disposed = true;
        unlisten?.();
      };
    },
  );

  // 广播目标：默认仅激活窗格；显式勾选后同步到所有勾选窗格（默认关闭广播）。
  const [broadcastEnabled, setBroadcastEnabled] = createSignal(false);
  const [broadcastTargets, setBroadcastTargets] = createSignal<Set<string>>(new Set());

  const panes = createMemo(() => listPaneIds(layout()));
  const activeTargets = () => (broadcastEnabled() ? panes().filter((id) => broadcastTargets().has(id)) : [activePaneId()]);

  // 命令条输入：仅路由到激活窗格或勾选目标（广播开启且勾选了目标）。
  const routeInput = (event: Event) => {
    const command = (event as CustomEvent<string>).detail;
    if (typeof command !== "string") return;
    const targets = activeTargets();
    if (targets.length > 1 && isDangerousCommand(command)) {
      window.alert(t("terminal.dangerousBroadcastDenied"));
      return;
    }
    if (targets.length === 1 && isDangerousCommand(command)) {
      if (!window.confirm(t("terminal.dangerousConfirm", { command }))) return;
      const backend = props.backend ?? createSshTerminalBackend();
      void backend.recordDangerousCommand(props.sessionId ?? "", command).catch(() => undefined);
    }
    for (const paneId of targets) {
      window.dispatchEvent(new CustomEvent("vigilx:pane-input", { detail: { paneId, command } }));
    }
  };

  createEffect(
    () => ({ enabled: broadcastEnabled(), targets: broadcastTargets(), active: activePaneId(), layout: layout() }),
    () => {
      window.addEventListener("vigilx:command", routeInput);
      return () => window.removeEventListener("vigilx:command", routeInput);
    },
  );

  const splitActive = (direction: SplitNode["direction"]) => {
    const nextIndex = paneIndex() + 1;
    const newPane: Pane = {
      id: `pane-${nextIndex}`,
      title: `shell ${nextIndex}`,
      // 每个窗格独立的会话 id：关闭窗格只断开自己，不影响其它窗格。
      sessionId: props.sessionId ? `${props.sessionId}#${nextIndex}` : "",
    };
    const next = splitPane(layout(), activePaneId(), newPane, direction);
    if (!next) return;
    setLayout(next);
    setPaneSessions((previous) => ({ ...previous, [newPane.id]: newPane.sessionId }));
    setPaneIndex(nextIndex);
    setActivePaneId(newPane.id);
  };

  const requestClose = (paneId: string) => {
    if (panes().length <= 1) return;
    if (canClosePane(layout(), paneId)) setConfirmClose(paneId);
  };

  const closeConfirmed = () => {
    const paneId = confirmClose();
    if (!paneId) return;
    const next = removePane(layout(), paneId);
    if (next) {
      setLayout(next);
      setPaneSessions((previous) => {
        const copy = { ...previous };
        delete copy[paneId];
        return copy;
      });
      if (activePaneId() === paneId) setActivePaneId(listPaneIds(next)[0]);
      setBroadcastTargets((previous) => {
        const copy = new Set(previous);
        copy.delete(paneId);
        return copy;
      });
    }
    setConfirmClose(null);
  };

  const toggleTarget = (paneId: string, checked: boolean) => {
    setBroadcastTargets((previous) => {
      const copy = new Set(previous);
      if (checked) copy.add(paneId);
      else copy.delete(paneId);
      return copy;
    });
  };

  return (
    <div class="multipane-host" data-ui="multipane-host">
      <div class="multipane-toolbar" data-testid="multipane-toolbar">
        <div class="multipane-tabs" role="tablist" aria-label={t("terminal.sessions")}>
          <For each={panes()}>
            {(paneId) => (
              <button
                type="button"
                role="tab"
                aria-selected={activePaneId() === paneId ? "true" : "false"}
                class={`session-tab${activePaneId() === paneId ? " active" : ""}`}
                data-testid={`pane-tab-${paneId}`}
                onClick={() => setActivePaneId(paneId)}
              >
                <span class={`session-dot${props.sessionId ? " online" : ""}`} />
                <span>{t("tabs.shell", { index: Number(paneId.split("-")[1]) })}</span>
              </button>
            )}
          </For>
        </div>
        <div class="multipane-actions">
          <button type="button" data-testid="split-row" onClick={() => splitActive("row")} title={t("terminal.splitRow")}>
            {t("terminal.splitRow")}
          </button>
          <button type="button" data-testid="split-column" onClick={() => splitActive("column")} title={t("terminal.splitColumn")}>
            {t("terminal.splitColumn")}
          </button>
          <label class="multipane-broadcast-toggle" title={t("terminal.broadcastHint")}>
            <input
              type="checkbox"
              data-testid="broadcast-enabled"
              checked={broadcastEnabled()}
              onChange={(event) => setBroadcastEnabled(event.currentTarget.checked)}
            />
            <span>{t("terminal.broadcast")}</span>
          </label>
        </div>
      </div>
      <Show when={broadcastEnabled()}>
        <div class="multipane-broadcast-bar" data-testid="broadcast-bar" role="status">
          <strong>{t("terminal.broadcastOn")}</strong>
          <For each={panes()}>
            {(paneId) => (
              <label class="multipane-target">
                <input
                  type="checkbox"
                  data-testid={`broadcast-target-${paneId}`}
                  checked={broadcastTargets().has(paneId)}
                  onChange={(event) => toggleTarget(paneId, event.currentTarget.checked)}
                />
                <span>{t("tabs.shell", { index: Number(paneId.split("-")[1]) })}</span>
              </label>
            )}
          </For>
        </div>
      </Show>
      <div class="multipane-layout">
      <LayoutRenderer
        node={layout()}
        paneSessions={paneSessions()}
          backend={props.backend}
          onSplitRatio={(split, ratio) => setLayout((current) => setSplitRatio(current, split, ratio))}
          onClose={requestClose}
        />
      </div>
      <Show when={confirmClose()}>
        <div class="multipane-confirm" role="alertdialog" aria-modal="true" data-testid="close-confirm">
          <p>{t("terminal.closeConfirm")}</p>
          <button type="button" data-testid="close-confirm-yes" onClick={closeConfirmed}>
            {t("terminal.closeYes")}
          </button>
          <button type="button" data-testid="close-confirm-no" onClick={() => setConfirmClose(null)}>
            {t("terminal.closeNo")}
          </button>
        </div>
      </Show>
    </div>
  );
};

function LayoutRenderer(props: {
  node: LayoutNode;
  paneSessions: Record<string, string>;
  backend?: TerminalBackend;
  onSplitRatio: (split: SplitNode, ratio: number) => void;
  onClose: (paneId: string) => void;
}) {
  return (
    <Show when={props.node.kind === "pane"} fallback={<SplitRenderer {...props} />}>
      <PaneLeaf
        paneId={(props.node as { kind: "pane"; paneId: string }).paneId}
        sessionId={props.paneSessions[(props.node as { kind: "pane"; paneId: string }).paneId]}
        backend={props.backend}
        onClose={props.onClose}
      />
    </Show>
  );
}

function PaneLeaf(props: { paneId: string; sessionId: string; backend?: TerminalBackend; onClose: (paneId: string) => void }) {
  return (
    <div class="multipane-leaf" data-testid={`pane-leaf-${props.paneId}`}>
      <button
        type="button"
        class="multipane-close"
        data-testid={`pane-close-${props.paneId}`}
        onClick={() => props.onClose(props.paneId)}
      >
        ×
      </button>
      <TerminalPane sessionId={props.sessionId} backend={props.backend} />
    </div>
  );
}
export default MultipaneHost;

function SplitRenderer(props: {
  node: LayoutNode;
  paneSessions: Record<string, string>;
  backend?: TerminalBackend;
  onSplitRatio: (split: SplitNode, ratio: number) => void;
  onClose: (paneId: string) => void;
}) {
  const split = () => props.node as SplitNode;
  const ratio = () => `${(split().ratio * 100).toFixed(1)}%`;
  const direction = () => split().direction;
  return (
    <div
      class={`multipane-split ${direction()}`}
      style={{
        display: "grid",
        "grid-template-columns": direction() === "row" ? `${ratio()} 4px 1fr` : "1fr",
        "grid-template-rows": direction() === "column" ? `${ratio()} 4px 1fr` : "1fr",
        height: "100%",
        width: "100%",
      }}
    >
      <LayoutRenderer
        node={split().first}
        paneSessions={props.paneSessions}
        backend={props.backend}
        onSplitRatio={props.onSplitRatio}
        onClose={props.onClose}
      />
      <div
        class={`multipane-gutter ${direction()}`}
        data-testid={`gutter-${split().id}`}
        role="separator"
        aria-orientation={direction() === "row" ? "vertical" : "horizontal"}
        onPointerDown={(event) => {
          event.preventDefault();
          const target = event.currentTarget as HTMLElement;
          target.setPointerCapture(event.pointerId);
          const rect = target.parentElement!.getBoundingClientRect();
          const onMove = (moveEvent: PointerEvent) => {
            const nextRatio =
              direction() === "row"
                ? (moveEvent.clientX - rect.left) / rect.width
                : (moveEvent.clientY - rect.top) / rect.height;
            props.onSplitRatio(split(), nextRatio);
          };
          const cleanupDrag = () => {
            target.removeEventListener("pointermove", onMove);
            target.removeEventListener("pointerup", onUp);
            target.removeEventListener("pointercancel", onUp);
            target.removeEventListener("lostpointercapture", onUp);
          };
          const onUp = () => {
            if (target.hasPointerCapture(event.pointerId)) {
              target.releasePointerCapture(event.pointerId);
            }
            cleanupDrag();
          };
          target.addEventListener("pointermove", onMove);
          target.addEventListener("pointerup", onUp);
          target.addEventListener("pointercancel", onUp);
          target.addEventListener("lostpointercapture", onUp);
          onCleanup(cleanupDrag);
        }}
      />
      <LayoutRenderer
        node={split().second}
        paneSessions={props.paneSessions}
        backend={props.backend}
        onSplitRatio={props.onSplitRatio}
        onClose={props.onClose}
      />
    </div>
  );
}
