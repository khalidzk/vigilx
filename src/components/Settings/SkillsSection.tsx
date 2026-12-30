import { createSignal, For, Show, type Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
import type { AiSkillRecord } from "../../lib/ipc/ai-db";
import { createSkillsService } from "../../lib/ai/skills";

/** Skills 管理（PRD-AI-008）：导入 / 搜索 / 启停 / 编辑 / 删除；仅启用技能进 AI 上下文。 */
const SkillsSection: Component = () => {
  const { t, hasMessage } = useI18n();
  const service = createSkillsService();
  const [skills, setSkills] = createSignal<AiSkillRecord[]>([]);
  const [query, setQuery] = createSignal("");
  const [importText, setImportText] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [editing, setEditing] = createSignal<AiSkillRecord | null>(null);
  const [busy, setBusy] = createSignal(false);

  const refresh = async () => setSkills(await service.search(query()));
  void refresh();

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
    } finally {
      setBusy(false);
    }
  };

  const importSkill = () =>
    run(async () => {
      await service.importJson(importText());
      setImportText("");
    });

  const saveEdit = () => {
    const skill = editing();
    if (!skill) return;
    void run(async () => {
      await service.update(skill);
      setEditing(null);
    });
  };

  return (
    <div class="settings-section" data-testid="settings-skills">
      <div class="settings-row">
        <input
          type="search"
          data-testid="skills-search"
          placeholder={t("skills.searchPlaceholder")}
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            void refresh();
          }}
        />
      </div>
      <Show when={error()}>
        <p class="settings-row-hint" role="alert" data-testid="skills-error">{error()}</p>
      </Show>
      <ul class="skills-list" data-testid="skills-list">
        <For each={skills()}>
          {(skill) => (
            <li class="skills-item" data-testid="skills-item" data-skill-id={skill.id}>
              <label>
                <input
                  type="checkbox"
                  data-testid="skills-enabled"
                  checked={skill.enabled}
                  disabled={busy()}
                  onChange={(event) => void run(() => service.setEnabled(skill.id, event.currentTarget.checked))}
                />
                <strong>{skill.name}</strong>
              </label>
              <Show when={skill.description}>
                <p class="settings-row-hint">{skill.description}</p>
              </Show>
              <div class="skills-actions">
                <button type="button" data-testid="skills-edit" onClick={() => setEditing({ ...skill })}>
                  {t("common.edit")}
                </button>
                <button type="button" data-testid="skills-delete" disabled={busy()} onClick={() => void run(() => service.remove(skill.id))}>
                  {t("common.delete")}
                </button>
              </div>
            </li>
          )}
        </For>
      </ul>
      <Show when={skills().length === 0}>
        <p class="settings-row-hint">{t("skills.empty")}</p>
      </Show>

      <Show when={editing()}>
        {(skill) => (
          <form
            class="skills-editor"
            data-testid="skills-editor"
            onSubmit={(event) => {
              event.preventDefault();
              saveEdit();
            }}
          >
            <label>
              {t("skills.name")}
              <input
                data-testid="skills-edit-name"
                value={skill().name}
                onInput={(event) => setEditing({ ...skill(), name: event.currentTarget.value })}
              />
            </label>
            <label>
              {t("skills.prompt")}
              <textarea
                data-testid="skills-edit-prompt"
                rows={5}
                value={skill().prompt}
                onInput={(event) => setEditing({ ...skill(), prompt: event.currentTarget.value })}
              />
            </label>
            <footer>
              <button type="button" onClick={() => setEditing(null)}>{t("common.cancel")}</button>
              <button type="submit" data-testid="skills-save" disabled={busy()}>{t("common.save")}</button>
            </footer>
          </form>
        )}
      </Show>

      <details class="skills-import" data-testid="skills-import">
        <summary>{t("skills.importTitle")}</summary>
        <textarea
          data-testid="skills-import-text"
          rows={6}
          placeholder={'{ "name": "nginx 排障", "prompt": "先看错误日志", "tools": ["logs.tail"] }'}
          value={importText()}
          onInput={(event) => setImportText(event.currentTarget.value)}
        />
        <button type="button" data-testid="skills-import-button" disabled={busy() || !importText().trim()} onClick={() => void importSkill()}>
          {t("skills.importButton")}
        </button>
      </details>
    </div>
  );
};

export default SkillsSection;
