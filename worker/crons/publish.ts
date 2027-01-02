import { defineScheduled } from "void";
import { publish } from "../publish.ts";

/** 15分ごと。変えるときは src/public.ts の PUBLISH_MINUTES も直す */
export const cron = "*/15 * * * *";

export default defineScheduled(async (_controller, env) => {
  console.log("publish", await publish(env));
});
