import { type CSSProperties, type ReactNode, useEffect } from "react";
import { Link } from "../Link";
import { KEYS_PATH } from "../router";
import "../editor/editor.css";

const bullet = (indent: number, text: string) => (
  <div className="cm-line" style={{ "--indent": indent } as CSSProperties}>
    {Array.from({ length: indent }, (_, i) => (
      <span key={i} className={i === indent - 1 ? "cm-indent cm-bullet" : "cm-indent"} />
    ))}
    {text}
  </div>
);
const table = (name: string, rows: string[][]) => (
  <div className="cm-table">
    <div className="cm-table-name">{name}</div>
    <table>
      <tbody>
        {rows.map((cells) => (
          <tr key={cells[0]}>
            {cells.map((cell) => (
              <td key={cell}>
                <div>{cell}</div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
const pageLink = (title: string) => <span className="cm-page-link">{title}</span>;
const urlLink = (label: string) => <span className="cm-url-link">{label}</span>;

/** 書き方と、エディターでの見え方。見え方には、エディターと同じ CSS クラスを使う */
const GROUPS: { name: string; rows: [source: string, result: ReactNode, note?: string][] }[] = [
  {
    name: "リンク",
    rows: [
      [
        "[ページ名]",
        pageLink("ページ名"),
        "[ を打つと候補が出ます。まだ無いページでも構いません",
      ],
      [
        "[/仕事/会議メモ]",
        pageLink("/仕事/会議メモ"),
        "別のプロジェクトのページへのリンク。自分のプロジェクトだけで働きます。[/ を打つと候補が出ます。/ の後ろに空白を入れると斜体になります",
      ],
      ["[/仕事]", pageLink("/仕事"), "プロジェクトの一覧へのリンク"],
      ["https://example.com", urlLink("https://example.com")],
      ["[例のサイト https://example.com]", urlLink("例のサイト"), "URL が先でも構いません"],
      [
        "[https://example.com/a.png]",
        "画像を表示",
        "png、jpg、gif、webp、svg、avif の URL。押すと画像そのものを開きます。タイトルのすぐ下に置くと、幅いっぱいに広がります。手元の画像を追加すると、自動で書き込まれます。カーソルのある行でも画像のまま見え、Backspace でまとめて消せます",
      ],
      [
        "[https://youtu.be/dQw4w9WgXcQ]",
        "サムネイルを表示",
        "YouTube の動画、ショート、ライブの URL。押すと新しいタブで動画を開きます。[ ] で囲まない URL や [名前 URL] は、普通のリンクになります",
      ],
    ],
  },
  {
    name: "文字の装飾",
    rows: [
      ["[* 太字]", <span className="cm-bold">太字</span>, "記号の後ろに空白が要ります"],
      [
        "[** 見出し]",
        <span className="cm-bold cm-bold-2">見出し</span>,
        "* を増やすほど大きくなります(4つまで)",
      ],
      ["[/ 斜体]", <span className="cm-italic">斜体</span>],
      ["[- 打ち消し]", <span className="cm-strike">打ち消し</span>],
      ["[_ 下線]", <span className="cm-underline">下線</span>],
      [
        "[*_ 太字と下線]",
        <span className="cm-bold cm-underline">太字と下線</span>,
        "記号は組み合わせられます",
      ],
      ["`コード`", <span className="cm-inline-code">コード</span>, "中の記法は働きません"],
    ],
  },
  {
    name: "行",
    rows: [
      [
        " 項目\n  その下の項目",
        <>
          {bullet(1, "項目")}
          {bullet(2, "その下の項目")}
        </>,
        "行頭の空白の数だけ深くなります。Tab で深く、Shift+Tab で浅く",
      ],
      ["> 引用", <div className="cm-line cm-l-quote"> 引用</div>],
      [
        "code:hello.js\n alert(1)\n alert(2)",
        <>
          <div className="cm-line cm-l-code-start">code:hello.js</div>
          <div className="cm-line cm-l-code"> alert(1)</div>
          <div className="cm-line cm-l-code"> alert(2)</div>
        </>,
        "code: の次から、字下げした行が続くところまで",
      ],
      [
        "table:在庫\n 品名\t数\n りんご\t3",
        table("在庫", [
          ["品名", "数"],
          ["りんご", "3"],
        ]),
        "セルはタブで区切ります。画面の右下の、表のアイコンで入れると、セルを押してそのまま書けます。1行目は見出しになります。セルの中でも、リンク、画像、文字の装飾が使えます",
      ],
    ],
  },
];

export function NotationHelp() {
  useEffect(() => {
    document.title = "記法のヘルプ - memori";
  }, []);

  return (
    <main className="help">
      <h1>記法のヘルプ</h1>
      <p>
        1行目がページのタイトルになります。タイトルの中で使える記法は [ページ名] だけで、[ ] はページの名前に入りません。カーソルのある行だけ、記法がそのまま見えます。
        <Link href={KEYS_PATH}>操作のヘルプ</Link>
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">書き方</th>
            <th scope="col">見え方</th>
          </tr>
        </thead>
        {GROUPS.map(({ name, rows }) => (
          <tbody key={name}>
            <tr>
              <th scope="rowgroup" colSpan={2}>
                {name}
              </th>
            </tr>
            {rows.map(([source, result, note]) => (
              <tr key={source}>
                <td>
                  <code>{source}</code>
                </td>
                <td>
                  <div className="editor">{result}</div>
                  {note && <small>{note}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </main>
  );
}
