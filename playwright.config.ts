import { defineConfig } from "@playwright/test";

// 開発用とは別のローカル DB を毎回作り直して使う
const STATE = ".cloudflare/e2e-state";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  timeout: 15_000,
  use: { baseURL: "http://localhost:4173", browserName: "chromium" },
  webServer: {
    command: [
      `rm -rf ${STATE}`,
      `npm run db:local -- --persist-to ${STATE}`,
      "npm run build",
      "npm run preview -- --port 4173 --strictPort",
    ].join(" && "),
    env: { MEMORI_STATE: STATE },
    url: "http://localhost:4173",
    timeout: 120_000,
  },
});
