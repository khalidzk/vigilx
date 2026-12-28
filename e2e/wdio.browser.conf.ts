process.env.VITE_E2E = "1";

export const config = {
  runner: "local",
  specs: [["./specs/*.spec.ts"]],
  maxInstances: 1,
  capabilities: [
    {
      browserName: "chrome",
      "goog:chromeOptions": {
        // VIGILX_E2E_LANG=en-US 可在本机复现 CI runner 的语言环境（LESSONS §12）。
        args: [
          "--headless=new",
          "--disable-gpu",
          ...(process.env.VIGILX_E2E_LANG ? [`--lang=${process.env.VIGILX_E2E_LANG}`, `--accept-lang=${process.env.VIGILX_E2E_LANG}`] : []),
        ],
      },
      "goog:loggingPrefs": { browser: "ALL" },
      "wdio:tauriServiceOptions": {
        mode: "browser",
        devServerUrl: "http://localhost:5173",
      },
    },
  ],
  services: [
    [
      "@wdio/tauri-service",
      {
        mode: "browser",
        devServerUrl: "http://localhost:5173",
        devServer: {
          command: "pnpm dev",
          cwd: "./",
          timeoutMs: 60000,
          reuseExistingServer: true,
        },
        captureFrontendLogs: true,
      },
    ],
  ],
  logLevel: "info",
  outputDir: "./e2e/logs",
  bail: 0,
  baseUrl: "http://localhost:5173",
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
