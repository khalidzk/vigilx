import { cleanup, fireEvent, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import SkillsSection from "./SkillsSection";
import type { AiSkillRecord } from "../../lib/ipc/ai-db";

const store: AiSkillRecord[] = [];
const listSkills = vi.fn(async () => [...store]);
const upsertSkill = vi.fn(async (skill: AiSkillRecord) => {
  const index = store.findIndex((entry) => entry.id === skill.id);
  if (index >= 0) store[index] = skill;
  else store.push(skill);
});
const deleteSkill = vi.fn(async (id: string) => {
  const index = store.findIndex((entry) => entry.id === id);
  if (index >= 0) store.splice(index, 1);
});

vi.mock("../../lib/ipc/ai-db", () => ({
  aiDatabase: vi.fn(async () => ({ listSkills, upsertSkill, deleteSkill })),
}));

function renderSection() {
  return render(() => (
    <I18nProvider i18n={createI18n("zh-CN")}>
      <SkillsSection />
    </I18nProvider>
  ));
}

afterEach(cleanup);

describe("SkillsSection", () => {
  beforeEach(() => {
    store.length = 0;
    listSkills.mockClear();
    upsertSkill.mockClear();
    deleteSkill.mockClear();
  });

  it("lists skills and toggles enabled", async () => {
    store.push({ id: "1", name: "nginx 排障", description: "d", prompt: "p", toolAllowlist: [], enabled: false });
    renderSection();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-testid="skills-item"]').length).toBe(1));
    const toggle = document.querySelector('[data-testid="skills-enabled"]') as HTMLInputElement;
    fireEvent.change(toggle, { target: { checked: true } });
    await vi.waitFor(() => expect(store[0].enabled).toBe(true));
  });

  it("imports a valid JSON as disabled by default and shows it in the list", async () => {
    const { getByTestId } = renderSection();
    const text = getByTestId("skills-import-text");
    fireEvent.input(text, { target: { value: JSON.stringify({ name: "k8s", prompt: "先看 pods", tools: ["logs.tail"] }) } });
    await vi.waitFor(() => expect(getByTestId("skills-import-button").hasAttribute("disabled")).toBe(false));
    fireEvent.click(getByTestId("skills-import-button"));
    await vi.waitFor(() => expect(document.querySelectorAll('[data-testid="skills-item"]').length).toBe(1));
    expect(store[0].enabled).toBe(false);
    expect(store[0].toolAllowlist).toEqual(["logs.tail"]);
  });

  it("surfaces a localized error for invalid JSON", async () => {
    const { getByTestId, findByTestId } = renderSection();
    fireEvent.input(getByTestId("skills-import-text"), { target: { value: "{bad" } });
    await vi.waitFor(() => expect(getByTestId("skills-import-button").hasAttribute("disabled")).toBe(false));
    fireEvent.click(getByTestId("skills-import-button"));
    expect((await findByTestId("skills-error")).textContent).toContain("JSON");
  });

  it("deletes a skill", async () => {
    store.push({ id: "1", name: "x", description: "", prompt: "p", toolAllowlist: [], enabled: false });
    renderSection();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-testid="skills-delete"]').length).toBe(1));
    fireEvent.click(document.querySelector('[data-testid="skills-delete"]') as HTMLElement);
    await vi.waitFor(() => expect(store.length).toBe(0));
    expect(deleteSkill).toHaveBeenCalledWith("1");
  });
});
