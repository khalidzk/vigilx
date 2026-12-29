/** 浏览器 E2E 用内存设置库（VITE_E2E=1 时由 Vite alias 替换真实 SQLite 入口）。 */
let stored: unknown = null;

export async function settingsDatabase() {
  return {
    async load() {
      return stored;
    },
    async save(settings: unknown) {
      stored = settings;
    },
  };
}
