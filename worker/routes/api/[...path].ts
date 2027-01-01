import { defineHandler } from "void";
import app from "../../index.ts";

const handler = defineHandler((c) => app.fetch(c.req.raw, c.env, c.executionCtx));

export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT };
