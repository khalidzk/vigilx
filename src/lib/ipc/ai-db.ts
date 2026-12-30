import type { SqlExecutor } from "./hosts-db";
import type { AiProtocol, AiProvider } from "../ai/model";
import { vigilxDatabase } from "./sqlite";

export interface AiSkillRecord {
  id: string;
  name: string;
  description: string;
  prompt: string;
  toolAllowlist: string[];
  enabled: boolean;
}

interface ProviderRow {
  id: string;
  name: string;
  protocol: string;
  base_url: string;
  model: string;
}

interface SkillRow {
  id: string;
  name: string;
  description: string;
  prompt: string;
  tool_allowlist: string;
  enabled: number;
}

export function mapSkillRow(row: SkillRow): AiSkillRecord {
  let toolAllowlist: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.tool_allowlist);
    if (Array.isArray(parsed)) toolAllowlist = parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    toolAllowlist = [];
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    prompt: row.prompt,
    toolAllowlist,
    enabled: row.enabled === 1,
  };
}

export function mapProviderRow(row: ProviderRow): AiProvider {
  return {
    id: row.id,
    name: row.name,
    protocol: row.protocol as AiProtocol,
    baseUrl: row.base_url,
    model: row.model,
  };
}

export function createAiDatabase(executor: SqlExecutor) {
  return {
    async listProviders(): Promise<AiProvider[]> {
      const rows = await executor.select<ProviderRow>(
        "SELECT id, name, protocol, base_url, model FROM ai_providers ORDER BY name",
      );
      return rows.map(mapProviderRow);
    },
    async upsertProvider(provider: AiProvider): Promise<void> {
      await executor.execute(
        "INSERT INTO ai_providers (id, name, protocol, base_url, model) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, protocol = excluded.protocol, base_url = excluded.base_url, model = excluded.model",
        [provider.id, provider.name, provider.protocol, provider.baseUrl, provider.model],
      );
    },
    async deleteProvider(id: string): Promise<void> {
      await executor.execute("DELETE FROM ai_providers WHERE id = ?", [id]);
    },
    async listSkills(): Promise<AiSkillRecord[]> {
      const rows = await executor.select<SkillRow>(
        "SELECT id, name, description, prompt, tool_allowlist, enabled FROM ai_skills ORDER BY name",
      );
      return rows.map(mapSkillRow);
    },
    async upsertSkill(skill: AiSkillRecord): Promise<void> {
      await executor.execute(
        `INSERT INTO ai_skills (id, name, description, prompt, tool_allowlist, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, description = excluded.description, prompt = excluded.prompt,
           tool_allowlist = excluded.tool_allowlist, enabled = excluded.enabled,
           updated_at = CURRENT_TIMESTAMP`,
        [skill.id, skill.name, skill.description, skill.prompt, JSON.stringify(skill.toolAllowlist), skill.enabled ? 1 : 0],
      );
    },
    async deleteSkill(id: string): Promise<void> {
      await executor.execute("DELETE FROM ai_skills WHERE id = ?", [id]);
    },
  };
}

export type AiDatabase = ReturnType<typeof createAiDatabase>;

/** 生产入口：共享 SQLite 连接池；浏览器 E2E / 测试由 alias 替换整个模块。 */
export async function aiDatabase(): Promise<AiDatabase> {
  return createAiDatabase(await vigilxDatabase());
}
