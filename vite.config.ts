import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import path from "node:path";

export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias:
      process.env.VITE_E2E === "1"
        ? [
            {
              find: /^.*\/ipc\/hosts-db$/,
              replacement: path.resolve("e2e/mocks/hosts-db.ts"),
            },
            {
              find: /^.*\/ipc\/settings-db$/,
              replacement: path.resolve("e2e/mocks/settings-db.ts"),
            },
            {
              find: /^.*\/ipc\/history-db$/,
              replacement: path.resolve("e2e/mocks/history-db.ts"),
            },
            {
              find: /^.*\/ipc\/ai-db$/,
              replacement: path.resolve("e2e/mocks/ai-db.ts"),
            },
          ]
        : [],
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/target/**"],
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    environment: "happy-dom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    // .tmp/ 是临时目录红线（评审扫描副本、参考资料都在这里），测试与覆盖率必须忽略
    exclude: ["e2e/**", "node_modules/**", "dist/**", ".tmp/**", "docs/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["src/lib/**/*.ts", "src/components/**/*.{ts,tsx}"],
      thresholds: {
        global: {
          branches: 70,
          functions: 70,
          lines: 70,
          statements: 70,
        },
      },
    },
  },
});
