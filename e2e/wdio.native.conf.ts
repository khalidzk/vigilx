import path from "node:path";

// native E2E 走真实二进制 + WDIO 桥接：src/main.tsx 只在 VITE_WDIO_E2E=1 时加载桥接插件，
// 而该变量必须在 Vite 打包时烘进前端——所以二进制只能用 `pnpm e2e:native:build` 构建
//（scripts/e2e/build-native-e2e.mjs），在 wdio 运行期设置环境变量没有用。

const appBinaryPath =
  process.env.VIGILX_BIN ?? path.resolve("src-tauri/target/debug/vigilx.exe");

export const config = {
  runner: "local",
  specs: ["./specs/native/**/*.native.spec.ts"],
  maxInstances: 1,
  capabilities: [
    {
      browserName: "tauri",
      "tauri:options": {
        application: appBinaryPath,
      },
    },
  ],
  services: [
    [
      "@wdio/tauri-service",
      {
        driverProvider: "embedded",
        captureFrontendLogs: true,
      },
    ],
  ],
  logLevel: "info",
  outputDir: "./e2e/logs",
  bail: 0,
  waitforTimeout: 15000,
  connectionRetryTimeout: 120000,
  connectionRetryCount: 2,
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: {
    ui: "bdd",
    timeout: 60000,
  },
};
