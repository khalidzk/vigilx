import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import type { JSX } from "@solidjs/web";
import { useI18n, type MessageKey } from "../../lib/i18n";
import { useSettingsService } from "../../lib/settings/provider";
import { getDataDir, getAppInfo } from "../../lib/ipc/system";
import { hostRepository } from "../../lib/hosts/repository";

/** 行式表单容器：标题 + 灰色说明 + 右侧控件（设置中心信息架构基准）。 */
export function SettingsRow(props: { titleKey: MessageKey; hintKey?: MessageKey; children: JSX.Element }): JSX.Element {
  const { t } = useI18n();
  return (
    <div class="settings-row" data-ui="settings-row">
      <div class="settings-row-text">
        <span class="settings-row-title">{t(props.titleKey)}</span>
        <Show when={props.hintKey}>
          <span class="settings-row-hint">{t(props.hintKey!)}</span>
        </Show>
      </div>
      <div class="settings-row-control">{props.children}</div>
    </div>
  );
}

export function ComingSoonRow(props: { titleKey: MessageKey }) {
  const { t } = useI18n();
  return (
    <div class="settings-row settings-row-disabled" data-ui="settings-row-disabled" data-testid="settings-row-disabled">
      <div class="settings-row-text">
        <span class="settings-row-title">{t(props.titleKey)}</span>
        <span class="settings-row-hint">{t("settings.comingSoon")}</span>
      </div>
    </div>
  );
}

export function useSaveFeedback() {
  const service = useSettingsService();
  const [rejected, setRejected] = createSignal<string[]>([]);
  const [savedTick, setSavedTick] = createSignal(0);
  const [saveFailed, setSaveFailed] = createSignal(false);
  const update = async (patch: Parameters<typeof service.update>[0]) => {
    try {
      const bad = await service.update(patch);
      setRejected(bad);
      setSaveFailed(false);
      if (bad.length === 0) setSavedTick((tick) => tick + 1);
    } catch {
      setRejected([]);
      setSaveFailed(true);
    }
  };
  return { update, rejected, savedTick, saveFailed };
}

function SaveBadge(props: { rejected: string[]; savedTick: number; saveFailed: boolean }) {
  const { t } = useI18n();
  return (
    <Show
      when={props.saveFailed}
      fallback={
        <Show
          when={props.rejected.length === 0}
          fallback={
            <span class="settings-save-badge error" data-testid="settings-save-rejected">
              {t("settings.saveRejected", { keys: props.rejected.join(", ") })}
            </span>
          }
        >
          <Show when={props.savedTick > 0}>
            <span class="settings-save-badge" data-testid="settings-saved">
              {t("settings.saved")}
            </span>
          </Show>
        </Show>
      }
    >
      <span class="settings-save-badge error" data-testid="settings-save-failed">
        {t("settings.saveFailed")}
      </span>
    </Show>
  );
}

export const GeneralSection: Component = () => {
  const { t } = useI18n();
  const { update, rejected, savedTick, saveFailed } = useSaveFeedback();
  const service = useSettingsService();
  const [dataDir, setDataDir] = createSignal<string | null>(null);
  const [clearState, setClearState] = createSignal<"idle" | "confirm" | "done" | "failed">("idle");
  const [clearResult, setClearResult] = createSignal<{ count: number; failed: string[] }>({ count: 0, failed: [] });
  const [clearing, setClearing] = createSignal(false);
  createEffect(
    () => 1,
    () => {
      queueMicrotask(() => void getDataDir().then(setDataDir));
    },
  );
  const current = () => service.settings().locale;
  const options = [
    { value: "auto", key: "settings.language.auto" as MessageKey },
    { value: "zh-CN", key: "settings.language.zh" as MessageKey },
    { value: "en-US", key: "settings.language.en" as MessageKey },
  ] as const;
  return (
    <div data-testid="settings-section-general">
      <SettingsRow titleKey="settings.general.language" hintKey="settings.general.languageHint">
        <div class="settings-segmented" role="radiogroup" aria-label={t("settings.general.language")}>
          <For each={options}>
            {(option) => (
              <button
                type="button"
                role="radio"
                aria-checked={current() === option.value ? "true" : "false"}
                class={`settings-segment${current() === option.value ? " active" : ""}`}
                data-testid={`settings-locale-${option.value}`}
                onClick={() => void update({ locale: option.value })}
              >
                {t(option.key)}
              </button>
            )}
          </For>
        </div>
      </SettingsRow>
      <SettingsRow titleKey="settings.general.dataDir" hintKey="settings.general.dataDirHint">
        <code class="settings-data-dir" data-testid="settings-data-dir">
          {dataDir() ?? "—"}
        </code>
      </SettingsRow>
      <SettingsRow titleKey="settings.general.clearCredentials" hintKey="settings.general.clearCredentialsHint">
        <Show
          when={clearState() === "confirm"}
          fallback={
            <button
              type="button"
              class="settings-mini-btn"
              data-testid="clear-credentials"
              disabled={clearing()}
              onClick={() => setClearState("confirm")}
            >
              {t("settings.general.clearCredentialsButton")}
            </button>
          }
        >
          <div class="settings-clear-confirm" data-testid="clear-credentials-confirm-row">
            <span class="settings-clear-warning" role="alert">{t("settings.general.clearCredentialsConfirm")}</span>
            <div class="settings-clear-actions">
            <button
              type="button"
              class="settings-mini-btn"
              data-testid="clear-credentials-cancel"
              disabled={clearing()}
              onClick={() => setClearState("idle")}
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              class="settings-mini-btn danger"
              data-testid="clear-credentials-confirm"
              disabled={clearing()}
              onClick={() => {
                setClearing(true);
                void hostRepository
                  .clearAllCredentials()
                  .then((result) => {
                    setClearResult({ count: result.deleted, failed: result.failed });
                    setClearState(result.failed.length > 0 ? "failed" : "done");
                  })
                  .catch(() => setClearState("failed"))
                  .finally(() => setClearing(false));
              }}
            >
              {t("settings.general.clearCredentialsButton")}
            </button>
            </div>
          </div>
        </Show>
      </SettingsRow>
      <Show when={clearState() === "done" || clearState() === "failed"}>
        <p class="settings-row-hint" role="status" data-testid="clear-credentials-result">
          {clearState() === "done"
            ? t("settings.general.clearCredentialsDone", { count: clearResult().count })
            : t("settings.general.clearCredentialsFailed", { names: clearResult().failed.join(", ") })}
        </p>
      </Show>
      <SaveBadge rejected={rejected()} savedTick={savedTick()} saveFailed={saveFailed()} />
    </div>
  );
};

export const AppearanceSection: Component = () => {
  const { t } = useI18n();
  const { update, rejected, savedTick, saveFailed } = useSaveFeedback();
  const service = useSettingsService();
  const currentMode = () => service.settings().theme.mode;
  const fontScale = () => service.settings().appearance.fontScale;
  const modes = [
    { value: "auto", key: "settings.theme.auto" as MessageKey },
    { value: "light", key: "settings.theme.light" as MessageKey },
    { value: "dark", key: "settings.theme.dark" as MessageKey },
  ] as const;
  return (
    <div data-testid="settings-section-appearance">
      <SettingsRow titleKey="settings.appearance.theme" hintKey="settings.appearance.themeHint">
        <div class="settings-segmented" role="radiogroup" aria-label={t("settings.appearance.theme")}>
          <For each={modes}>
            {(mode) => (
              <button
                type="button"
                role="radio"
                aria-checked={currentMode() === mode.value ? "true" : "false"}
                class={`settings-segment${currentMode() === mode.value ? " active" : ""}`}
                data-testid={`settings-theme-${mode.value}`}
                onClick={() => void update({ theme: { ...service.settings().theme, mode: mode.value } })}
              >
                {t(mode.key)}
              </button>
            )}
          </For>
        </div>
      </SettingsRow>
      <SettingsRow titleKey="settings.appearance.fontScale" hintKey="settings.appearance.fontScaleHint">
        <input
          type="range"
          min="0.85"
          max="1.3"
          step="0.05"
          value={fontScale()}
          data-testid="settings-font-scale"
          aria-label={t("settings.appearance.fontScale")}
          onChange={(event) => void update({ appearance: { fontScale: Number(event.currentTarget.value) } })}
        />
        <span class="settings-scale-value">{fontScale().toFixed(2)}×</span>
      </SettingsRow>
      <SaveBadge rejected={rejected()} savedTick={savedTick()} saveFailed={saveFailed()} />
    </div>
  );
};

export const ConnectionSection: Component = () => {
  const service = useSettingsService();
  const { t } = useI18n();
  const { update, rejected, savedTick, saveFailed } = useSaveFeedback();
  const connection = () => service.settings().connection;
  return (
    <div data-testid="settings-section-connection">
      <SettingsRow titleKey="settings.connection.auto" hintKey="settings.connection.autoHint">
        <input
          type="checkbox"
          data-testid="settings-auto-reconnect"
          checked={connection().autoReconnect}
          aria-label={t("settings.connection.auto")}
          onChange={(event) => void update({ connection: { ...connection(), autoReconnect: event.currentTarget.checked } })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.connection.delay">
        <input
          type="number"
          min="500"
          max="60000"
          step="500"
          data-testid="settings-reconnect-delay"
          value={connection().reconnectDelayMs}
          aria-label={t("settings.connection.delay")}
          onChange={(event) => void update({ connection: { ...connection(), reconnectDelayMs: Number(event.currentTarget.value) } })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.connection.attempts">
        <input
          type="number"
          min="0"
          max="10"
          step="1"
          data-testid="settings-reconnect-attempts"
          value={connection().maxReconnectAttempts}
          aria-label={t("settings.connection.attempts")}
          onChange={(event) => void update({ connection: { ...connection(), maxReconnectAttempts: Number(event.currentTarget.value) } })}
        />
      </SettingsRow>
      <SaveBadge rejected={rejected()} savedTick={savedTick()} saveFailed={saveFailed()} />
    </div>
  );
};

export const WorkbenchSection: Component = () => {
  const service = useSettingsService();
  const { t } = useI18n();
  const { update, rejected, savedTick, saveFailed } = useSaveFeedback();
  const workbench = () => service.settings().workbench;
  return (
    <div data-testid="settings-section-workbench">
      <SettingsRow titleKey="settings.workbench.host">
        <input type="checkbox" data-testid="settings-host-panel" checked={!workbench().hostPanelHidden} aria-label={t("settings.workbench.host")} onChange={(event) => void update({ workbench: { ...workbench(), hostPanelHidden: !event.currentTarget.checked } })} />
      </SettingsRow>
      <SettingsRow titleKey="settings.workbench.monitor">
        <input type="checkbox" data-testid="settings-monitor-panel" checked={!workbench().monitorPanelHidden} aria-label={t("settings.workbench.monitor")} onChange={(event) => void update({ workbench: { ...workbench(), monitorPanelHidden: !event.currentTarget.checked } })} />
      </SettingsRow>
      <SaveBadge rejected={rejected()} savedTick={savedTick()} saveFailed={saveFailed()} />
    </div>
  );
};

export const AboutSection: Component = () => {
  const [info, setInfo] = createSignal<{ name: string; version: string; platform: string; profile: string } | null>(null);
  createEffect(
    () => 1,
    () => {
      queueMicrotask(() =>
        getAppInfo()
          .then(setInfo)
          .catch(() => setInfo(null)),
      );
    },
  );
  const rows = [
    { key: "settings.about.name" as MessageKey, value: () => info()?.name },
    { key: "settings.about.version" as MessageKey, value: () => info()?.version },
    { key: "settings.about.platform" as MessageKey, value: () => info()?.platform },
    { key: "settings.about.profile" as MessageKey, value: () => info()?.profile },
  ];
  return (
    <div data-testid="settings-section-about">
      <For each={rows}>
        {(row) => (
          <SettingsRow titleKey={row.key}>
            <code class="settings-data-dir" data-testid={`settings-about-${row.key.split(".").at(-1)}`}>
              {row.value() ?? "—"}
            </code>
          </SettingsRow>
        )}
      </For>
    </div>
  );
};
