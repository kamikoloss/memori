import { defineScheduled } from "void";
import { sweepUnusedFiles } from "../unused.ts";

/** 毎日 UTC 0時(日本時間 9時)。変えるときは worker/unused.ts の nextSweep も直す */
export const cron = "0 0 * * *";

export default defineScheduled(async (controller, env) => {
  const deleted = await sweepUnusedFiles(env.DB, env.IMAGES, controller.scheduledTime);
  console.log(`unused files: deleted ${deleted.length}`, deleted);
});
