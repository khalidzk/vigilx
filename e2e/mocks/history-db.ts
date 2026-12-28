/** 浏览器 E2E 用内存历史库（VITE_E2E=1 时由 Vite alias 替换真实 SQLite 入口）。 */
import type { HistorySample } from "../../src/lib/monitor/history";

const samples: HistorySample[] = [];

export async function historyDatabase() {
  return {
    async append(_sessionId: string, sample: HistorySample) {
      samples.push(sample);
    },
    async query(_sessionId: string, sinceMs: number) {
      return samples.filter((sample) => sample.receivedAt >= sinceMs);
    },
    async prune(beforeMs: number) {
      for (let index = samples.length - 1; index >= 0; index -= 1) {
        if (samples[index].receivedAt < beforeMs) samples.splice(index, 1);
      }
    },
  };
}
