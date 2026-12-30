import type { AiProvider } from "../../src/lib/ai/model";

const providers: AiProvider[] = [];

/** 浏览器 E2E 用内存供应商库（VITE_E2E=1 时由 Vite alias 替换真实入口）。 */
export async function aiDatabase() {
  return {
    async listProviders() {
      return [...providers];
    },
    async upsertProvider(provider: AiProvider) {
      const index = providers.findIndex((entry) => entry.id === provider.id);
      if (index >= 0) providers[index] = provider;
      else providers.push(provider);
    },
    async deleteProvider(id: string) {
      const index = providers.findIndex((entry) => entry.id === id);
      if (index >= 0) providers.splice(index, 1);
    },
  };
}
