import { expect, test } from "vitest";
import { defineTool, handleMcp, integer, list, object, oneOf, optional, text } from "./rpc.ts";

const echo = defineTool(
  "echo",
  "返す",
  "引数をそのまま返す",
  { readOnlyHint: true, openWorldHint: false },
  {
    name: text("", { min: 1 }),
    from: optional(integer("位置", 0), 0),
    kind: optional(oneOf("a", "b")),
    edits: optional(list(object({ old: text() }))),
  },
  async (args) => args,
);

const send = (body: unknown, headers: Record<string, string> = {}, method = "POST") =>
  handleMcp(
    new Request("https://memori.example/mcp", {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: method === "POST" ? JSON.stringify(body) : undefined,
    }),
    { name: "test", version: "1", instructions: "説明", tools: () => [echo] },
  );
const rpc = async (method: string, params?: object) =>
  (await send({ jsonrpc: "2.0", id: 7, method, params })).json();
const call = async (args: object) =>
  ((await rpc("tools/call", { name: "echo", arguments: args })) as { result: unknown }).result;

test("知らないバージョンを頼まれたら、使える最新のものを返す", async () => {
  expect(await rpc("initialize", { protocolVersion: "2025-06-18" })).toMatchObject({
    id: 7,
    result: { protocolVersion: "2025-06-18", instructions: "説明" },
  });
  expect(await rpc("initialize", { protocolVersion: "2099-01-01" })).toMatchObject({
    result: { protocolVersion: "2025-11-25" },
  });
  expect((await send({ id: 1, method: "ping" }, { "MCP-Protocol-Version": "2099-01-01" })).status).toBe(400);
});

test("引数の決まりを JSON Schema で伝える", async () => {
  expect(await rpc("tools/list")).toMatchObject({
    result: {
      tools: [
        {
          name: "echo",
          inputSchema: {
            properties: { name: { type: "string", minLength: 1 }, from: { default: 0 } },
            required: ["name"],
          },
        },
      ],
    },
  });
});

test("正しい引数だけを渡す", async () => {
  expect(await call({ name: "x" })).toEqual({
    content: [{ type: "text", text: '{"name":"x","from":0}' }],
  });
  for (const args of [
    {},
    { name: "" },
    { name: 1 },
    { name: "x", from: -1 },
    { name: "x", from: 1.5 },
    { name: "x", kind: "c" },
    { name: "x", edits: [] },
    { name: "x", edits: [{}] },
    { name: "x", nam: "y" },
  ]) {
    expect(await call(args), JSON.stringify(args)).toMatchObject({ isError: true });
  }
});

test("決まりに合わないリクエストを断る", async () => {
  expect((await send({ method: "notifications/initialized" })).status).toBe(202);
  expect((await send(null)).status).toBe(400);
  expect((await send([])).status).toBe(400);
  expect((await send({}, {}, "GET")).status).toBe(405);
  // ブラウザがほかのサイトから、確認なしに送れる形
  expect((await send({ id: 1, method: "ping" }, { "Content-Type": "text/plain" })).status).toBe(415);
  expect(await rpc("nothing")).toMatchObject({ error: { code: -32601 } });
  expect(await rpc("tools/call", { name: "nothing" })).toMatchObject({ error: { code: -32602 } });
});
