import { titleOf } from "../syntax";
import type { Page, SaveRequest, SaveResponse } from "../types";

export type SaveStatus =
  | "saved"
  | "pending"
  | "untitled"
  | "duplicate"
  | "error"
  | "conflict";

interface Options {
  page: Pick<Page, "id" | "version" | "text" | "linksSettled">;
  save: (id: string, body: SaveRequest) => Promise<SaveResponse>;
  onStatus: (status: SaveStatus) => void;
  onSaved: (text: string, result: Extract<SaveResponse, { ok: true }>) => void;
  delay?: number;
  retryDelay?: number;
}

/** 入力が落ち着いたら保存する。保存は必ず1つずつ行い、失敗したら再試行する */
export class PageSaver {
  status: SaveStatus = "saved";
  private version: number;
  private savedText: string;
  private text: string;
  private titleEditing = false;
  /** false なら、タイトルを打ち終えたあとにリンク元を書き換えてもらう必要がある */
  private linksSettled: boolean;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private disposed = false;
  /** 競合した相手の内容。null なら削除されている */
  remote: Page | null = null;

  constructor(private readonly options: Options) {
    this.version = options.page.version;
    this.savedText = this.text = options.page.text;
    this.linksSettled = options.page.linksSettled;
    // 前回、書き換えが終わる前に閉じられた
    if (!this.linksSettled) this.schedule(0);
  }

  get dirty() {
    return this.text !== this.savedText;
  }

  get savedVersion() {
    return this.version;
  }

  change(text: string, titleEditing = false) {
    this.text = text;
    this.titleEditing = titleEditing;
    if (this.status === "conflict") return;
    this.setStatus(this.dirty ? "pending" : "saved");
    this.schedule(this.options.delay ?? 1000);
  }

  /** カーソルがタイトルに入った、または離れた */
  setTitleEditing(titleEditing: boolean) {
    this.titleEditing = titleEditing;
    // 未保存の内容があれば、その保存のときに一緒に書き換わる
    if (!titleEditing && !this.linksSettled && !this.dirty) void this.start();
  }

  /** タイトルも打ち終えたものとして、保存待ちの内容をすぐに保存し、終わるまで待つ */
  flush(): Promise<void> {
    this.titleEditing = false;
    return this.start();
  }

  private start(): Promise<void> {
    clearTimeout(this.timer);
    this.running ??= this.run().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  /** 競合したとき、相手の変更を捨てて手元の内容で上書きする */
  overwrite(): Promise<void> {
    this.version = this.remote?.version ?? 0;
    this.setStatus("pending");
    return this.flush();
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (!this.disposed) this.timer = setTimeout(() => void this.start(), ms);
  }

  private setStatus(status: SaveStatus) {
    if (status === this.status) return;
    this.status = status;
    if (!this.disposed) this.options.onStatus(status);
  }

  private async run() {
    while (
      (this.dirty || (!this.linksSettled && !this.titleEditing)) &&
      this.status !== "conflict"
    ) {
      const { text, titleEditing } = this;
      if (!titleOf(text)) {
        this.setStatus("untitled");
        return;
      }
      this.setStatus("pending");
      let result: SaveResponse;
      try {
        result = await this.options.save(this.options.page.id, {
          text,
          baseVersion: this.version,
          titleEditing,
        });
      } catch {
        this.setStatus("error");
        this.schedule(this.options.retryDelay ?? 5000);
        return;
      }
      if (result.ok) {
        if (!titleEditing) this.linksSettled = !result.more;
        else if (this.version === 0 || titleOf(text) !== titleOf(this.savedText)) {
          this.linksSettled = false;
        }
        this.version = result.version;
        this.savedText = text;
        if (!this.disposed) this.options.onSaved(text, result);
      } else if (result.reason === "conflict") {
        this.remote = result.page;
        this.setStatus("conflict");
        return;
      } else if (this.text === text) {
        // 入力途中のタイトルが偶然重なっただけかもしれないので、次の入力でまた試す
        this.setStatus("duplicate");
        return;
      }
    }
    if (!this.dirty) this.setStatus("saved");
  }
}
