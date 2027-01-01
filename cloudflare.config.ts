import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "memori",
    entrypoint,
    compatibilityDate: "2026-12-17",
    observability: { enabled: true },
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    env: {
      DB: bindings.d1({ id: "81bda680-da01-42a0-8161-c21a25c86f32", name: "memori" }),
      IMAGES: bindings.r2({ name: "memori-images" }),
    },
  },
});
