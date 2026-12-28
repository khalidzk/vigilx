import { createEffect, createSignal, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { useSettingsService } from "../../lib/settings/provider";
import {
  clearDiagnostics,
  getDiagnosticsStatus,
  setDiagnosticsEnabled,
  type DiagnosticsStatus,
} from "../../lib/ipc/diagnostics";
import { SettingsRow } from "./sections";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const DiagnosticsSection: Component = () => {
  const { t } = useI18n();
  const service = useSettingsService();
  const [status, setStatus] = createSignal<DiagnosticsStatus | null>(null);
  const [error, setError] = createSignal(false);

  const refresh = async () => {
    try {
      setStatus(await getDiagnosticsStatus());
      setError(false);
    } catch {
      setError(true);
    }
  };

  createEffect(
    () => 1,
    () => {
      queueMicrotask(() => void refresh());
    },
  );

  const enabled = () => service.settings().diagnostics.enabled;

  const toggle = async (next: boolean) => {
    try {
      const rejected = await service.update({ diagnostics: { enabled: next } });
      if (rejected.length > 0) {
        setError(true);
        return;
      }
      setStatus(await setDiagnosticsEnabled(next));
      setError(false);
    } catch {
      setError(true);
    }
  };

  const clear = async () => {
    try {
      setStatus(await clearDiagnostics());
      setError(false);
    } catch {
      setError(true);
    }
  };

  return (
    <div data-testid="settings-section-diagnostics">
      <SettingsRow titleKey="settings.diagnostics.enable" hintKey="settings.diagnostics.enableHint">
        <label class="settings-switch">
          <input
            type="checkbox"
            data-testid="diagnostics-enabled"
            checked={enabled()}
            onChange={(event) => void toggle(event.currentTarget.checked)}
          />
          <span>{enabled() ? t("settings.diagnostics.on") : t("settings.diagnostics.off")}</span>
        </label>
      </SettingsRow>
      <SettingsRow titleKey="settings.diagnostics.path" hintKey="settings.diagnostics.pathHint">
        <code class="settings-data-dir" data-testid="diagnostics-path">
          {status()?.path ?? "—"}
        </code>
      </SettingsRow>
      <SettingsRow titleKey="settings.diagnostics.size">
        <span class="settings-scale-value" data-testid="diagnostics-size">
          {status() ? formatBytes(status()!.sizeBytes) : "—"}
        </span>
        <button type="button" class="settings-mini-btn" data-testid="diagnostics-clear" onClick={() => void clear()}>
          {t("settings.diagnostics.clear")}
        </button>
      </SettingsRow>
      <Show when={status()?.rotated}>
        <span class="settings-row-hint">{t("settings.diagnostics.rotated")}</span>
      </Show>
      <Show when={error()}>
        <span class="settings-save-badge error" data-testid="settings-save-failed">
          {t("settings.saveFailed")}
        </span>
      </Show>
      <p class="settings-row-hint">{t("settings.diagnostics.privacy")}</p>
    </div>
  );
};

export default DiagnosticsSection;
