import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// テストが開発用のローカル DB を触らないよう、保存先を変えられるようにする
const statePath = process.env.MEMORI_STATE;

export default defineConfig({
  plugins: [
    react(),
    // 単体テストは Worker を起動しない
    !process.env.VITEST && cloudflare(statePath ? { persistState: { path: statePath } } : {}),
  ],
  test: { include: ["{src,worker}/**/*.test.ts"] },
});
