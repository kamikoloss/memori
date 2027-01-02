import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { voidPlugin } from "void";

// npm run db:local と同じ場所。テストが開発用のローカル DB を触らないよう、変えられるようにする
const persistTo = process.env.MEMORI_STATE ?? ".cloudflare/state";

export default defineConfig({
  plugins: [
    react(),
    // 単体テストは Worker を起動しない
    !process.env.VITEST && voidPlugin({ persistTo }),
  ],
  // 公開用の CSS(worker/publicHtml.ts)は、本物を読み込む
  test: { include: ["{src,worker}/**/*.test.ts"], css: true },
});
