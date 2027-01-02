import { defineHandler } from "void";
import { mcp } from "../mcp.ts";

const handler = defineHandler((c) => mcp.fetch(c.req.raw, c.env, c.executionCtx));

export { handler as DELETE, handler as GET, handler as POST };
