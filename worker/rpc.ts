/**
 * MCP(Streamable HTTP)のうち、道具の一覧と呼び出しだけを、状態を持たずに受け持つ。
 * 公式の SDK は読み込みと最初の呼び出しだけで CPU 時間を 100ms 以上使い、無料枠(1回 10ms)に収まらない
 */

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

/** 引数1つの決まり。AI に見せる JSON Schema と、届いた値の確認を兼ねる */
export interface Field<T> {
  schema: Record<string, unknown>;
  required: boolean;
  /** 合わなければ例外にする */
  parse(value: unknown, name: string): T;
}
export type Fields = Record<string, Field<unknown>>;
export type Args<F extends Fields> = { [K in keyof F]: F[K] extends Field<infer T> ? T : never };

/** AI に理由を伝えて、やり直してもらう失敗 */
export class ToolError extends Error {}

export const text = (description = "", { min = 0 } = {}): Field<string> => ({
  schema: { type: "string", ...(description && { description }), ...(min && { minLength: min }) },
  required: true,
  parse(value, name) {
    if (typeof value !== "string") throw new ToolError(`${name} は文字列にしてください`);
    if (value.length < min) throw new ToolError(`${name} が空です`);
    return value;
  },
});

export const integer = (description: string, min: number): Field<number> => ({
  schema: { type: "integer", minimum: min, description },
  required: true,
  parse(value, name) {
    if (!Number.isSafeInteger(value) || (value as number) < min) {
      throw new ToolError(`${name} は ${min} 以上の整数にしてください`);
    }
    return value as number;
  },
});

export const oneOf = <T extends string>(...values: T[]): Field<T> => ({
  schema: { type: "string", enum: values },
  required: true,
  parse(value, name) {
    if (!values.includes(value as T)) throw new ToolError(`${name} は ${values.join("、")} のどれかです`);
    return value as T;
  },
});

export const list = <T>(item: Field<T>, description = ""): Field<T[]> => ({
  schema: { type: "array", items: item.schema, minItems: 1, ...(description && { description }) },
  required: true,
  parse(value, name) {
    if (!Array.isArray(value) || !value.length) throw new ToolError(`${name} は空でない配列にしてください`);
    return value.map((v, i) => item.parse(v, `${name}[${i}]`));
  },
});

const objectSchema = (fields: Fields) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(fields).map(([name, f]) => [name, f.schema])),
  required: Object.keys(fields).filter((name) => fields[name]!.required),
  additionalProperties: false,
});

export const object = <F extends Fields>(fields: F): Field<Args<F>> => ({
  schema: objectSchema(fields),
  required: true,
  parse(value, name) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new ToolError(`${name} の形が不正です`);
    }
    const values = value as Record<string, unknown>;
    // 名前を間違えた引数を黙って捨てると、頼んだことと違う結果になる
    const unknown = Object.keys(values).find((key) => !Object.hasOwn(fields, key));
    if (unknown) throw new ToolError(`${unknown} という引数はありません`);
    return Object.fromEntries(
      Object.entries(fields).map(([key, field]) => {
        if (values[key] === undefined && field.required) throw new ToolError(`${key} が必要です`);
        return [key, field.parse(values[key], key)];
      }),
    ) as Args<F>;
  },
});

/** 省いてもよい。省くと fallback になる */
export const optional = <T, D extends T | undefined = undefined>(
  field: Field<T>,
  fallback?: D,
): Field<T | D> => ({
  schema: fallback === undefined ? field.schema : { ...field.schema, default: fallback },
  required: false,
  parse: (value, name) => (value === undefined ? (fallback as D) : field.parse(value, name)),
});

export type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

/** 道具が、JSON 以外も返すときに使う */
export class Contents {
  constructor(readonly list: Content[]) {}
}

export interface Annotations {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  openWorldHint: boolean;
}

export interface Tool {
  info: { name: string; title: string; description: string; annotations: Annotations; inputSchema: object };
  run(args: unknown): Promise<unknown>;
}

export const defineTool = <F extends Fields>(
  name: string,
  title: string,
  description: string,
  annotations: Annotations,
  fields: F,
  run: (args: Args<F>) => Promise<unknown>,
): Tool => ({
  info: { name, title, description, annotations, inputSchema: objectSchema(fields) },
  run: async (args) => run(object(fields).parse(args, "引数")),
});

export interface McpOptions {
  name: string;
  version: string;
  instructions: string;
  tools: () => Tool[];
}

async function callTool(tool: Tool, args: unknown) {
  try {
    const result = await tool.run(args);
    const content: Content[] =
      result instanceof Contents ? result.list : [{ type: "text", text: JSON.stringify(result) }];
    return { content };
  } catch (e) {
    const known = e instanceof ToolError;
    if (!known) console.error(e);
    const message = known ? e.message : "サーバーでエラーが起きました";
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

const failure = (status: number, code: number, message: string, id: unknown = null) =>
  Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status });

/** 1回の POST が1つのメッセージ。サーバーから話しかけることは無いので、GET は受け付けない */
export async function handleMcp(request: Request, options: McpOptions): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  // ブラウザがほかのサイトから確認なしに送れる形を受け付けない
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get("Content-Type") ?? "")) {
    return failure(415, -32000, "Content-Type は application/json にしてください");
  }
  const version = request.headers.get("MCP-Protocol-Version");
  if (version && !VERSIONS.includes(version)) {
    return failure(400, -32000, `対応しているバージョンは ${VERSIONS.join("、")} です`);
  }
  let message: { id?: unknown; method?: unknown; params?: Record<string, unknown> };
  try {
    message = (await request.json()) as typeof message;
  } catch {
    return failure(400, -32700, "JSON が不正です");
  }
  const { id, method, params = {} } = message ?? {};
  if (typeof method !== "string") return failure(400, -32600, "リクエストの形が不正です");
  // 通知には返事をしない
  if (id === undefined) return new Response(null, { status: 202 });

  const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize": {
      const wanted = params.protocolVersion as string;
      return reply({
        protocolVersion: VERSIONS.includes(wanted) ? wanted : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: options.name, version: options.version },
        instructions: options.instructions,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: options.tools().map((tool) => tool.info) });
    case "tools/call": {
      const tool = options.tools().find((t) => t.info.name === params.name);
      if (!tool) return failure(200, -32602, "この道具はありません", id);
      return reply(await callTool(tool, params.arguments ?? {}));
    }
    default:
      return failure(200, -32601, "このメソッドはありません", id);
  }
}
