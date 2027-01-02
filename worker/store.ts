import type { DurableObjectStorage } from "void/cloudflare";
import { filesIn } from "../src/image.ts";
import type { RoomRecord } from "./room.ts";
import { holdDraft, releaseDraft } from "./unused.ts";

/** Durable Object に1つの値として入れられるのは 2MB まで */
const CHUNK = 1_000_000;

interface Meta extends Omit<RoomRecord, "state"> {
  chunks: number;
  /** page_rooms に載せた */
  listed: boolean;
  /** draft_files に載せた */
  held?: boolean;
}

/** 部屋の内容の保存先。DB にあるページなら、部屋があることも page_rooms に残す */
export function roomStore(storage: DurableObjectStorage, db: D1Database, id: string) {
  let listed = false;
  /** draft_files に載せたファイル名。載せたことだけが分かっていれば null */
  let held: string | null = "";
  return {
    async get(): Promise<RoomRecord | null> {
      const meta = await storage.get<Meta>("meta");
      if (!meta) return null;
      listed = meta.listed;
      held = meta.held ? null : "";
      const keys = Array.from({ length: meta.chunks }, (_, i) => `state:${i}`);
      const found = await storage.get<Uint8Array>(keys);
      const chunks = keys.map((key) => found.get(key)!);
      const state = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
      let offset = 0;
      for (const chunk of chunks) {
        state.set(chunk, offset);
        offset += chunk.length;
      }
      const { epoch, version, clean } = meta;
      return { state, epoch, version, clean };
    },

    async put({ state, ...rest }: RoomRecord): Promise<void> {
      if (rest.version > 0 && !listed) {
        await db
          .prepare("INSERT OR IGNORE INTO page_rooms (page_id) SELECT id FROM pages WHERE id = ?1")
          .bind(id)
          .run();
        listed = true;
      }
      if (rest.clean && held !== "") {
        // 失敗しても、消されないファイルが残るだけ。次の保存でまた試す
        await releaseDraft(db, id).then(() => (held = ""), console.error);
      }
      const entries: Record<string, unknown> = {};
      let chunks = 0;
      for (let at = 0; at < state.length; at += CHUNK) {
        entries[`state:${chunks++}`] = state.slice(at, at + CHUNK);
      }
      await storage.put({ ...entries, meta: { ...rest, chunks, listed, held: held !== "" } satisfies Meta });
    },

    async hold(text: string): Promise<void> {
      const files = filesIn(text).join("\n");
      if (files === held) return;
      // 先に印を残す。逆だと、間で止まったときに、載せたことを忘れてしまう
      const meta = await storage.get<Meta>("meta");
      if (meta && !meta.held) await storage.put("meta", { ...meta, held: true } satisfies Meta);
      held = null;
      await holdDraft(db, id, text);
      held = files;
    },

    async clear(): Promise<void> {
      listed = false;
      await storage.deleteAll();
      held = "";
      await releaseDraft(db, id).catch(console.error);
    },
  };
}
