import { defineConfig } from "void/config";

export default defineConfig({
  target: "cloudflare",
  sourceDir: "worker",
  worker: { compatibility_date: "2026-12-17" },
  cloudflare: {
    name: "memori",
    workers_dev: true,
    preview_urls: true,
    observability: { enabled: true },
    d1_databases: [
      {
        binding: "DB",
        database_name: "memori",
        database_id: "81bda680-da01-42a0-8161-c21a25c86f32",
        migrations_dir: "migrations",
      },
    ],
    r2_buckets: [
      { binding: "FILES", bucket_name: "memori-files" },
      // 誰でも読める。公開するページと、その画像だけを置く(worker/publish.ts)
      { binding: "PUBLIC", bucket_name: "memori-public" },
    ],
  },
});
