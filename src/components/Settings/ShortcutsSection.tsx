import { createSignal, For, onCleanup, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { useSettingsService } from "../../lib/settings/provider";
import {
  acceleratorFromEvent,
  DEFAULT_SHORTCUTS,
  detectConflicts,
  displayAccelerator,
  beginRecording,
  endRecording,
  parseAccelerator,
  reservedAcceleratorKind,
  SHORTCUT_ACTIONS,
  type ShortcutAction,
} from "../../lib/shortcuts/shortcuts";
import { SettingsRow } from "./sections";

const ACTION_LABEL_KEYS = {
  openSettings: "settings.shortcuts.action.openSettings",
  toggleFiles: "settings.shortcuts.action.toggleFiles",
  toggleTransfers: "settings.shortcuts.action.toggleTransfers",
} as const;

const ShortcutsSection: Component = () => {
  const { t } = useI18n();
  const service = useSettingsService();
  const [recording, setRecording] = createSignal<ShortcutAction | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [errorKind, setErrorKind] = createSignal<string | null>(null);
  const fail = (kind: string, message: string) => {
    setErrorKind(kind);
    setError(message);
  };
  let activeCapture: ((event: KeyboardEvent) => void) | null = null;

  const detachCapture = () => {
    if (activeCapture) {
      window.removeEventListener("keydown", activeCapture, true);
      activeCapture = null;
    }
  };
  const stopRecording = () => {
    detachCapture();
    endRecording();
    setRecording(null);
  };
  onCleanup(() => {
    // 卸载时同时清掉模块级录制标志，否则全局快捷键会被永久暂停。
    detachCapture();
    endRecording();
  });

  const map = () => service.settings().shortcuts;
  const conflicts = () => detectConflicts(map());

  const startRecording = (action: ShortcutAction) => {
    stopRecording();
    setError(null);
    setErrorKind(null);
    beginRecording();
    const currentAction = action;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        stopRecording();
        return;
      }
      const accelerator = acceleratorFromEvent(event);
      if (!accelerator) return;
      if (!parseAccelerator(accelerator)) {
        fail("need-modifier", t("settings.shortcuts.needModifier"));
        stopRecording();
        return;
      }
      const reserved = reservedAcceleratorKind(accelerator);
      if (reserved) {
        fail(
          reserved === "terminal" ? "reserved-terminal" : "reserved-system",
          reserved === "terminal" ? t("settings.shortcuts.reservedTerminal") : t("settings.shortcuts.reservedSystem"),
        );
        stopRecording();
        return;
      }
      const current = service.settings().shortcuts;
      const owner = (Object.entries(current) as [ShortcutAction, string][]).find(
        ([other, value]) => other !== currentAction && displayAccelerator(value) === accelerator,
      );
      if (owner) {
        fail("conflict", t("settings.shortcuts.conflict", { action: t(ACTION_LABEL_KEYS[owner[0]]) }));
        stopRecording();
        return;
      }
      void service
        .update({ shortcuts: { ...current, [currentAction]: accelerator } })
        .then(() => {
          setError(null);
          setErrorKind(null);
        })
        .catch(() => fail("save-failed", t("settings.saveFailed")));
      stopRecording();
    };
    activeCapture = capture;
    window.addEventListener("keydown", capture, true);
    setRecording(currentAction);
  };

  const reset = (action: ShortcutAction) => {
    const current = service.settings().shortcuts;
    void service.update({ shortcuts: { ...current, [action]: DEFAULT_SHORTCUTS[action] } });
  };

  return (
    <div data-testid="settings-section-shortcuts">
      <For each={SHORTCUT_ACTIONS}>
        {(action) => (
          <SettingsRow titleKey={ACTION_LABEL_KEYS[action]} hintKey="settings.shortcuts.hint">
            <Show
              when={recording() === action}
              fallback={<kbd class="settings-kbd" data-testid={`shortcut-value-${action}`}>{displayAccelerator(map()[action])}</kbd>}
            >
              <span class="settings-recording" data-testid={`shortcut-recording-${action}`}>
                {t("settings.shortcuts.recording")}
              </span>
            </Show>
            <button
              type="button"
              class="settings-mini-btn"
              data-testid={`shortcut-record-${action}`}
              disabled={recording() !== null}
              onClick={() => startRecording(action)}
            >
              {t("settings.shortcuts.record")}
            </button>
            <button
              type="button"
              class="settings-mini-btn"
              data-testid={`shortcut-reset-${action}`}
              disabled={recording() !== null || map()[action] === DEFAULT_SHORTCUTS[action]}
              onClick={() => reset(action)}
            >
              {t("settings.shortcuts.reset")}
            </button>
            <Show when={conflicts()[action]}>
              <span class="settings-save-badge error" data-testid={`shortcut-conflict-${action}`}>
                {t("settings.shortcuts.conflict", { action: t(ACTION_LABEL_KEYS[conflicts()[action]!]) })}
              </span>
            </Show>
          </SettingsRow>
        )}
      </For>
      <Show when={error()}>
        <span class="settings-save-badge error" data-testid="shortcut-error" data-error-kind={errorKind() ?? undefined}>{error()}</span>
      </Show>
      <p class="settings-row-hint">{t("settings.shortcuts.hintGlobal")}</p>
    </div>
  );
};

export default ShortcutsSection;
