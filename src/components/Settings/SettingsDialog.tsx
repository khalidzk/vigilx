import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n, type MessageKey } from "../../lib/i18n";
import { slots } from "../../lib/extensions/slots";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

/** 设置中心模态框：左导航 + 右内容区，section 来自插槽注册表（ADR-0004/0005）。 */
const SettingsDialog: Component<SettingsDialogProps> = (props) => {
  const { t } = useI18n();
  const [activeId, setActiveId] = createSignal<string>();
  let dialogRef: HTMLDivElement | undefined;
  let cleanupKeydown: (() => void) | undefined;
  let restoreFocus: HTMLElement | null = null;

  const ordered = () => [...slots().settings].sort((a, b) => a.order - b.order);

  createEffect(
    () => {
      const list = ordered();
      const ids = list.map((section) => section.id);
      return {
        open: props.open,
        first: list.find((section) => section.id === ids[0])?.id,
        hasActive: ids.includes(activeId() ?? ""),
      };
    },
    ({ open, first, hasActive }) => {
      if (open && first && !hasActive) setActiveId(first);
    },
  );

  // 打开时把焦点收进对话框并挂文档级 ESC（焦点仍在外部按钮上时也能关闭）；
  // 关闭时清监听并把焦点还给触发元素。
  createEffect(
    () => props.open,
    (open, prevOpen) => {
      if (open && !prevOpen) {
        restoreFocus = (document.activeElement as HTMLElement | null) ?? null;
        queueMicrotask(() => dialogRef?.focus());
        const onKey = (event: KeyboardEvent) => {
          if (event.key === "Escape") props.onClose();
          if (event.key === "Tab" && dialogRef) {
            const focusable = Array.from(dialogRef.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            )).filter((element) => !element.hasAttribute("hidden"));
            const first = focusable[0];
            const last = focusable.at(-1);
            if (!first || !last) return;
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        };
        document.addEventListener("keydown", onKey);
        cleanupKeydown = () => document.removeEventListener("keydown", onKey);
        return;
      }
      if (!open && prevOpen) {
        cleanupKeydown?.();
        cleanupKeydown = undefined;
        if (restoreFocus?.isConnected) restoreFocus.focus();
        restoreFocus = null;
      }
    },
  );
  onCleanup(() => cleanupKeydown?.());

  const activeSection = () => ordered().find((section) => section.id === activeId());

  return (
    <Show when={props.open}>
      <div class="settings-overlay" data-ui="settings-overlay" data-testid="settings-overlay" onClick={() => props.onClose()}>
        <div
          class="settings-dialog"
          data-ui="settings-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={t("settings.title")}
          ref={dialogRef}
          tabindex={-1}
          onClick={(event) => event.stopPropagation()}
        >
          <header class="settings-dialog-head">
            <span class="settings-dialog-title">{t("settings.title")}</span>
            <button
              type="button"
              class="settings-close"
              data-testid="settings-close"
              aria-label={t("settings.close")}
              onClick={() => props.onClose()}
            >
              ×
            </button>
          </header>
          <div class="settings-dialog-body">
            <nav class="settings-nav" aria-label={t("settings.title")}>
              <For each={ordered()}>
                {(section) => (
                  <button
                    type="button"
                    class={`settings-nav-item${activeId() === section.id ? " active" : ""}`}
                    data-testid={`settings-nav-${section.id}`}
                    onClick={() => setActiveId(section.id)}
                  >
                    {t(section.titleKey as MessageKey)}
                  </button>
                )}
              </For>
            </nav>
            <div class="settings-content">
              <Show when={activeSection()} keyed fallback={<p class="settings-empty">{t("settings.empty")}</p>}>
                {(section) => <section.component />}
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  );
};

export default SettingsDialog;
