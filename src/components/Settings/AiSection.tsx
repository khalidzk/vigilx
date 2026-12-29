import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n, type MessageKey } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
import { providersService } from "../../lib/ai/providers";
import { validateAiProviderInput, type AiProvider, type AiProviderInput, type AiProviderFieldErrors } from "../../lib/ai/model";
import { SettingsRow } from "./sections";
import { useSettingsService } from "../../lib/settings/provider";
import type { Settings } from "../../lib/settings/schema";

const EMPTY_INPUT: AiProviderInput = { name: "", protocol: "openai", baseUrl: "", model: "", apiKey: "" };

/** AI 供应商（PRD-AI-001/007）：BYOK；密钥只进 keyring，保存后不回显。 */
const AiSection: Component = () => {
  const { t, hasMessage } = useI18n();
  const settings = useSettingsService();
  const [providers, setProviders] = createSignal<AiProvider[]>([]);
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [formOpen, setFormOpen] = createSignal(false);
  const [input, setInput] = createSignal<AiProviderInput>(EMPTY_INPUT);
  const [errors, setErrors] = createSignal<AiProviderFieldErrors>({});
  const [busy, setBusy] = createSignal(false);
  const [testResult, setTestResult] = createSignal<{ ok: boolean; text: string } | null>(null);

  const refresh = async () => setProviders(await providersService.list());
  createEffect(
    () => 1,
    () => {
      queueMicrotask(() => void refresh().catch(() => undefined));
    },
  );

  const patch = (partial: Partial<AiProviderInput>) => setInput((current) => ({ ...current, ...partial }));

  const openCreate = () => {
    setEditingId(null);
    setInput(EMPTY_INPUT);
    setErrors({});
    setTestResult(null);
    setFormOpen(true);
  };
  const openEdit = (provider: AiProvider) => {
    setEditingId(provider.id);
    setInput({ name: provider.name, protocol: provider.protocol, baseUrl: provider.baseUrl, model: provider.model, apiKey: "" });
    setErrors({});
    setTestResult(null);
    setFormOpen(true);
  };

  const save = async () => {
    const nextErrors = validateAiProviderInput(input(), editingId() !== null);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setBusy(true);
    try {
      await providersService.save(input(), editingId() ?? undefined);
      setFormOpen(false);
      await refresh();
    } catch (caught) {
      setTestResult({ ok: false, text: describeError(caught, t, hasMessage) });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setTestResult(null);
    try {
      const models = await providersService.testDraft(input(), editingId() ?? undefined);
      setTestResult({ ok: true, text: t("ai.testOk", { count: models.length }) });
    } catch (caught) {
      setTestResult({ ok: false, text: describeError(caught, t, hasMessage) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (provider: AiProvider) => {
    if (!window.confirm(t("ai.confirmDelete", { name: provider.name }))) return;
    try {
      await providersService.remove(provider.id);
      await refresh();
    } catch (caught) {
      setTestResult({ ok: false, text: describeError(caught, t, hasMessage) });
    }
  };

  const errorText = (key?: string) => (key ? t(key as MessageKey) : "");
  const context = () => settings.settings().ai.context;
  const approval = () => settings.settings().ai.approval;
  const redaction = () => settings.settings().ai.redaction;
  const updateContext = (patch: Partial<Settings["ai"]["context"]>) =>
    void settings.update({ ai: { ...settings.settings().ai, context: { ...context(), ...patch } } });
  const updateApproval = (patch: Partial<Settings["ai"]["approval"]>) =>
    void settings.update({ ai: { ...settings.settings().ai, approval: { ...approval(), ...patch } } });
  /** 关闭任一脱敏规则需显式确认（ADR-0008）；开启直接生效。 */
  const updateRedaction = (patch: Partial<Settings["ai"]["redaction"]>) => {
    const current = redaction();
    const keys: (keyof Settings["ai"]["redaction"])[] = ["credentials", "connectionStrings", "privateKeys", "internalHosts"];
    const turningOff = keys.some((key) => patch[key] === false && current[key] === true);
    if (turningOff && !window.confirm(t("settings.ai.redactionOffConfirm"))) return;
    void settings.update({ ai: { ...settings.settings().ai, redaction: { ...redaction(), ...patch } } });
  };

  return (
    <div data-testid="settings-section-ai">
      <For each={providers()}>
        {(provider) => (
          <SettingsRow titleKey="ai.providerRow">
            <div class="ai-provider-row" data-testid={`ai-provider-${provider.id}`}>
              <span>{provider.name}</span>
              <span class="settings-row-hint">{provider.protocol} · {provider.model}</span>
              <span class="ai-provider-key" data-testid={`ai-provider-key-${provider.id}`}>••••</span>
              <button type="button" class="settings-mini-btn" data-testid={`ai-edit-${provider.id}`} onClick={() => openEdit(provider)}>
                {t("common.edit")}
              </button>
              <button type="button" class="settings-mini-btn danger" data-testid={`ai-delete-${provider.id}`} onClick={() => void remove(provider)}>
                {t("common.delete")}
              </button>
            </div>
          </SettingsRow>
        )}
      </For>
      <Show when={!formOpen()}>
        <button type="button" class="settings-mini-btn" data-testid="ai-add" onClick={openCreate}>
          {t("ai.add")}
        </button>
      </Show>
      <Show when={formOpen()}>
        <div class="ai-provider-form" data-testid="ai-provider-form">
          <label>
            <span>{t("ai.name")}</span>
            <input data-testid="ai-name" value={input().name} onInput={(event) => patch({ name: event.currentTarget.value })} />
            <Show when={errors().name}><em class="field-error">{errorText(errors().name)}</em></Show>
          </label>
          <label>
            <span>{t("ai.protocol")}</span>
            <select data-testid="ai-protocol" value={input().protocol} onChange={(event) => patch({ protocol: event.currentTarget.value as AiProviderInput["protocol"] })}>
              <option value="openai">{t("ai.protocol.openai")}</option>
              <option value="anthropic">{t("ai.protocol.anthropic")}</option>
            </select>
          </label>
          <label>
            <span>{t("ai.baseUrl")}</span>
            <input data-testid="ai-base-url" value={input().baseUrl} placeholder="https://api.example.com/v1" onInput={(event) => patch({ baseUrl: event.currentTarget.value })} />
            <Show when={errors().baseUrl}><em class="field-error">{errorText(errors().baseUrl)}</em></Show>
          </label>
          <label>
            <span>{t("ai.model")}</span>
            <input data-testid="ai-model" value={input().model} placeholder="gpt-4o" onInput={(event) => patch({ model: event.currentTarget.value })} />
            <Show when={errors().model}><em class="field-error">{errorText(errors().model)}</em></Show>
          </label>
          <label>
            <span>{t("ai.apiKey")}</span>
            <input data-testid="ai-api-key" type="password" autocomplete="new-password" value={input().apiKey} placeholder={editingId() ? t("ai.apiKeyKeep") : ""} onInput={(event) => patch({ apiKey: event.currentTarget.value })} />
            <Show when={errors().apiKey}><em class="field-error">{errorText(errors().apiKey)}</em></Show>
          </label>
          <div class="settings-clear-actions">
            <button type="button" class="settings-mini-btn" data-testid="ai-test" disabled={busy()} onClick={() => void test()}>
              {t("ai.test")}
            </button>
            <button type="button" class="settings-mini-btn" data-testid="ai-save" disabled={busy()} onClick={() => void save()}>
              {t("common.save")}
            </button>
            <button type="button" class="settings-mini-btn" data-testid="ai-cancel" disabled={busy()} onClick={() => setFormOpen(false)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      </Show>
      <Show when={testResult()}>
        <p class="settings-row-hint" role="status" data-testid="ai-test-result" data-ok={testResult()!.ok ? "true" : "false"}>
          {testResult()!.text}
        </p>
      </Show>
      <SettingsRow titleKey="settings.ai.contextScreen" hintKey="settings.ai.contextScreenHint">
        <input
          type="checkbox"
          data-testid="settings-ai-context-screen"
          checked={context().screen}
          aria-label={t("settings.ai.contextScreen")}
          onChange={(event) => updateContext({ screen: event.currentTarget.checked })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.ai.contextSnapshot" hintKey="settings.ai.contextSnapshotHint">
        <input
          type="checkbox"
          data-testid="settings-ai-context-snapshot"
          checked={context().snapshot}
          aria-label={t("settings.ai.contextSnapshot")}
          onChange={(event) => updateContext({ snapshot: event.currentTarget.checked })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.ai.maxConcurrent" hintKey="settings.ai.maxConcurrentHint">
        <input
          type="number"
          min="1"
          max="16"
          step="1"
          data-testid="settings-ai-max-concurrent"
          value={approval().maxConcurrent}
          aria-label={t("settings.ai.maxConcurrent")}
          onChange={(event) => updateApproval({ maxConcurrent: Number(event.currentTarget.value) })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.ai.redactionCredentials" hintKey="settings.ai.redactionHint">
        <input
          type="checkbox"
          data-testid="settings-ai-redaction-credentials"
          checked={redaction().credentials}
          aria-label={t("settings.ai.redactionCredentials")}
          onChange={(event) => updateRedaction({ credentials: event.currentTarget.checked })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.ai.redactionConnectionStrings" hintKey="settings.ai.redactionHint">
        <input
          type="checkbox"
          data-testid="settings-ai-redaction-connection-strings"
          checked={redaction().connectionStrings}
          aria-label={t("settings.ai.redactionConnectionStrings")}
          onChange={(event) => updateRedaction({ connectionStrings: event.currentTarget.checked })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.ai.redactionPrivateKeys" hintKey="settings.ai.redactionHint">
        <input
          type="checkbox"
          data-testid="settings-ai-redaction-private-keys"
          checked={redaction().privateKeys}
          aria-label={t("settings.ai.redactionPrivateKeys")}
          onChange={(event) => updateRedaction({ privateKeys: event.currentTarget.checked })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.ai.redactionInternalHosts" hintKey="settings.ai.redactionHint">
        <input
          type="checkbox"
          data-testid="settings-ai-redaction-internal-hosts"
          checked={redaction().internalHosts}
          aria-label={t("settings.ai.redactionInternalHosts")}
          onChange={(event) => updateRedaction({ internalHosts: event.currentTarget.checked })}
        />
      </SettingsRow>
      <SettingsRow titleKey="settings.ai.readOnlyAllowlist" hintKey="settings.ai.readOnlyAllowlistHint">
        <textarea
          data-testid="settings-ai-allowlist"
          value={approval().readOnlyAllowlist.join("\n")}
          aria-label={t("settings.ai.readOnlyAllowlist")}
          onChange={(event) => updateApproval({ readOnlyAllowlist: event.currentTarget.value.split("\n").map((line) => line.trim()).filter(Boolean) })}
        />
      </SettingsRow>
    </div>
  );
};

export default AiSection;
