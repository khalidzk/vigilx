import { describe, expect, it, vi } from "vitest";
import { createSkillsService, parseSkillImport, type SkillsDatabase } from "./skills";
import type { AiSkillRecord } from "../ipc/ai-db";

function database(overrides: Partial<SkillsDatabase> = {}): SkillsDatabase {
  return {
    listSkills: vi.fn(async () => []),
    upsertSkill: vi.fn(async () => undefined),
    deleteSkill: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("parseSkillImport", () => {
  it("accepts a valid skill JSON and trims fields", () => {
    const skill = parseSkillImport(JSON.stringify({ name: "  nginx 排障 ", description: "常用命令", prompt: "先看日志", tools: ["logs.tail"] }));
    expect(skill.name).toBe("nginx 排障");
    expect(skill.toolAllowlist).toEqual(["logs.tail"]);
    expect(skill.enabled).toBe(false);
  });

  it("rejects empty name / prompt and unknown tool names", () => {
    expect(() => parseSkillImport(JSON.stringify({ name: "", prompt: "x" }))).toThrow("ai.skills.nameRequired");
    expect(() => parseSkillImport(JSON.stringify({ name: "a", prompt: "" }))).toThrow("ai.skills.promptRequired");
    expect(() => parseSkillImport(JSON.stringify({ name: "a", prompt: "x", tools: ["not a tool"] }))).toThrow("ai.skills.toolInvalid");
    expect(() => parseSkillImport("{not json")).toThrow("ai.skills.invalidJson");
  });

  it("bounds prompt length", () => {
    expect(() => parseSkillImport(JSON.stringify({ name: "a", prompt: "x".repeat(20_001) }))).toThrow("ai.skills.tooLong");
  });
});

describe("createSkillsService", () => {
  it("lists, searches case-insensitively, and only enables one at a time is not enforced (multi-enable allowed)", async () => {
    const db = database({
      listSkills: vi.fn(async () => [
        { id: "1", name: "Nginx 排障", description: "", prompt: "", toolAllowlist: [], enabled: true },
        { id: "2", name: "MySQL 慢查询", description: "", prompt: "", toolAllowlist: [], enabled: false },
      ]),
    });
    const service = createSkillsService({ database: async () => db });
    expect((await service.list()).length).toBe(2);
    expect((await service.search("nginx")).map((s) => s.id)).toEqual(["1"]);
    expect((await service.search("慢"))[0].id).toBe("2");
  });

  it("imports and saves as disabled by default; toggles enabled flag", async () => {
    const store: AiSkillRecord[] = [];
    const db = database({
      listSkills: vi.fn(async () => [...store]),
      upsertSkill: vi.fn(async (skill: AiSkillRecord) => {
        const index = store.findIndex((entry) => entry.id === skill.id);
        if (index >= 0) store[index] = skill;
        else store.push(skill);
      }),
    });
    const service = createSkillsService({ database: async () => db });
    const saved = await service.importJson(JSON.stringify({ name: "k8s", prompt: "先 kubectl get pods", tools: ["logs.tail"] }));
    expect(saved.enabled).toBe(false);
    expect(db.upsertSkill).toHaveBeenCalled();
    await service.setEnabled(saved.id, true);
    expect(store[0].enabled).toBe(true);
  });

  it("only enabled skills are exposed for prompt injection", async () => {
    const db = database({
      listSkills: vi.fn(async () => [
        { id: "1", name: "on", description: "d", prompt: "p1", toolAllowlist: [], enabled: true },
        { id: "2", name: "off", description: "d", prompt: "p2", toolAllowlist: [], enabled: false },
      ]),
    });
    const service = createSkillsService({ database: async () => db });
    const active = await service.enabledSkills();
    expect(active.map((s) => s.name)).toEqual(["on"]);
  });

  it("deletes by id", async () => {
    const db = database();
    const service = createSkillsService({ database: async () => db });
    await service.remove("abc");
    expect(db.deleteSkill).toHaveBeenCalledWith("abc");
  });
});
