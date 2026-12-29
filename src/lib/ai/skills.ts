import { aiDatabase, type AiDatabase, type AiSkillRecord } from "../ipc/ai-db";

/** Skills 数据库子集（便于测试注入）。 */
export type SkillsDatabase = Pick<AiDatabase, "listSkills" | "upsertSkill" | "deleteSkill">;

/** 注册表里合法的工具逻辑名；导入时校验，防止技能声明不存在的工具。 */
export const KNOWN_SKILL_TOOLS = [
  "host.facts.get",
  "monitor.snapshot",
  "terminal.screen.read",
  "logs.tail",
  "shell.exec",
  "sftp.read",
  "sftp.write",
  "hosts.select",
] as const;

const NAME_MAX = 64;
const DESCRIPTION_MAX = 256;
const PROMPT_MAX = 20_000;
const TOOLS_MAX = 16;

export interface SkillImportInput {
  name: string;
  description?: string;
  prompt: string;
  tools?: string[];
}

/** 导入文件 / 粘贴文本 → 技能记录；失败抛稳定 i18n 键。 */
export function parseSkillImport(text: string): AiSkillRecord {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("ai.skills.invalidJson");
  }
  if (typeof raw !== "object" || raw === null) throw new Error("ai.skills.invalidJson");
  const input = raw as Partial<SkillImportInput>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (!name) throw new Error("ai.skills.nameRequired");
  if (name.length > NAME_MAX || description.length > DESCRIPTION_MAX || prompt.length > PROMPT_MAX) {
    throw new Error("ai.skills.tooLong");
  }
  if (!prompt) throw new Error("ai.skills.promptRequired");
  const tools = Array.isArray(input.tools) ? input.tools : [];
  if (tools.length > TOOLS_MAX) throw new Error("ai.skills.tooLong");
  const toolAllowlist: string[] = [];
  for (const tool of tools) {
    if (typeof tool !== "string" || !(KNOWN_SKILL_TOOLS as readonly string[]).includes(tool)) {
      throw new Error("ai.skills.toolInvalid");
    }
    if (!toolAllowlist.includes(tool)) toolAllowlist.push(tool);
  }
  return {
    id: crypto.randomUUID(),
    name,
    description,
    prompt,
    toolAllowlist,
    enabled: false,
  };
}

export interface SkillsService {
  list(): Promise<AiSkillRecord[]>;
  search(query: string): Promise<AiSkillRecord[]>;
  importJson(text: string): Promise<AiSkillRecord>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  update(skill: AiSkillRecord): Promise<void>;
  remove(id: string): Promise<void>;
  /** 只有启用的技能会被注入 AI 上下文（SPEC-0006 §3.6）。 */
  enabledSkills(): Promise<AiSkillRecord[]>;
}

export function createSkillsService(options: { database?: () => Promise<SkillsDatabase> } = {}): SkillsService {
  const database = options.database ?? aiDatabase;
  return {
    async list() {
      return (await database()).listSkills();
    },
    async search(query) {
      const needle = query.trim().toLowerCase();
      const all = await (await database()).listSkills();
      if (!needle) return all;
      return all.filter((skill) =>
        [skill.name, skill.description, skill.prompt].some((field) => field.toLowerCase().includes(needle)),
      );
    },
    async importJson(text) {
      const skill = parseSkillImport(text);
      await (await database()).upsertSkill(skill);
      return skill;
    },
    async setEnabled(id, enabled) {
      const db = await database();
      const skill = (await db.listSkills()).find((entry) => entry.id === id);
      if (!skill) throw new Error("ai.skills.notFound");
      await db.upsertSkill({ ...skill, enabled });
    },
    async update(skill) {
      await (await database()).upsertSkill(skill);
    },
    async remove(id) {
      await (await database()).deleteSkill(id);
    },
    async enabledSkills() {
      return (await (await database()).listSkills()).filter((skill) => skill.enabled);
    },
  };
}

/** 启用技能拼成 system 提示词片段；无启用技能返回 null。 */
export function skillsSystemFragment(skills: AiSkillRecord[]): string | null {
  if (skills.length === 0) return null;
  return skills
    .map((skill) => {
      const tools = skill.toolAllowlist.length > 0 ? `\nAllowed tools: ${skill.toolAllowlist.join(", ")}` : "";
      return `## Skill: ${skill.name}\n${skill.description ? `${skill.description}\n` : ""}${skill.prompt}${tools}`;
    })
    .join("\n\n");
}
