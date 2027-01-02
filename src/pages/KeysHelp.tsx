import { useEffect } from "react";
import { Link } from "../Link";
import { HELP_PATH } from "../router";

/** mac を省くと、どちらも同じ操作 */
interface Row {
  action: string;
  keys: string[];
  mac?: string[];
  note?: string;
}

const GROUPS: { name: string; rows: Row[] }[] = [
  {
    name: "行",
    rows: [
      {
        action: "上下の行と入れ替える",
        keys: ["Ctrl+↑↓"],
        mac: ["⌥↑↓"],
        note: "1行目のタイトルとは入れ替わりません",
      },
      { action: "字下げを深くする、浅くする", keys: ["Tab", "Shift+Tab"], mac: ["Tab", "⇧Tab"] },
      { action: "箇条書きを終わる", keys: ["空の項目で Enter"] },
      { action: "次の行を足す", keys: ["Ctrl+Enter"], mac: ["⌘Enter"], note: "行の途中からでも使えます" },
      { action: "行を消す", keys: ["Ctrl+Shift+K"], mac: ["⇧⌘K"] },
    ],
  },
  {
    name: "リンク",
    rows: [
      {
        action: "選んだ文字をリンクにする",
        keys: ["Ctrl+K"],
        mac: ["⌘K"],
        note: "選んでいなければ [ ] を入れ、もう一度押すと ] の後ろへ抜けます。スマホでは、入力中に出る [ ] ボタンを使います",
      },
      { action: "候補から選ぶ", keys: ["[ を打って ↑↓、Enter"] },
      { action: "開く", keys: ["クリック"], note: "カーソルのある行では開きません" },
      { action: "ページや画像を新しいタブで開く", keys: ["Ctrl+クリック"], mac: ["⌘クリック"] },
    ],
  },
  {
    name: "表",
    rows: [
      {
        action: "入れる",
        keys: ["table:名前 で Enter"],
        note: "画面の右下の、表のアイコンからも入れられます。セルを押すと、行と列を増減するボタンが出ます",
      },
      {
        action: "次のセル、前のセルに動く",
        keys: ["Tab", "Shift+Tab"],
        mac: ["Tab", "⇧Tab"],
        note: "最後のセルで Tab を押すと、行が増えます",
      },
      {
        action: "下のセルに動く",
        keys: ["Enter"],
        note: "最後の行では行が増え、空の行でもう一度押すと、表の下に出ます",
      },
      { action: "行を足す、消す", keys: ["Ctrl+Enter", "Ctrl+Shift+K"], mac: ["⌘Enter", "⇧⌘K"] },
      { action: "上下の行と入れ替える", keys: ["Ctrl+↑↓"], mac: ["⌥↑↓"] },
      {
        action: "まとめて貼り付ける",
        keys: ["貼り付け"],
        note: "表計算ソフトでコピーした範囲は、選んだセルから右下に入ります",
      },
      { action: "表ごと消す", keys: ["表のすぐ下の行頭で Backspace を2回"] },
    ],
  },
  {
    name: "画像",
    rows: [
      {
        action: "追加する",
        keys: ["貼り付け", "ドラッグ"],
        note: "画面の右下の、画像のアイコンからも選べます",
      },
    ],
  },
  {
    name: "メモ",
    rows: [
      {
        action: "日記: 今日の日付のページに、時刻を付けて足す",
        keys: ["プロジェクトの一覧の「メモを書く」"],
        note: "つながらないときや、ログインが切れたときは端末に残り、あとから送られます",
      },
      {
        action: "共有: 1件ごとに新しいページを作る",
        keys: ["入力欄の上の「共有」"],
        note: "1行目がタイトルになります。同じ名前のページがあれば、そのまま残して「名前 (2)」を作ります。URL があれば、そのページの画像を1枚入れます",
      },
      { action: "入力欄から保存する", keys: ["Ctrl+Enter"], mac: ["⌘Enter"] },
      {
        action: "Android のホーム画面から書く",
        keys: ["アイコンを長押しして「メモを書く」"],
        note: "先に、Chrome のメニューの「ホーム画面に追加」から「インストール」を選んでおきます",
      },
      {
        action: "ほかのアプリから送る",
        keys: ["共有で memori を選ぶ"],
        note: "題名、文章、URL が「共有」の入力欄に入ります。確かめてから「ページを作る」を押します。「日記」に切り替えれば、日付のページに足せます",
      },
    ],
  },
  {
    name: "編集と移動",
    rows: [
      {
        action: "元に戻す",
        keys: ["Ctrl+Z"],
        mac: ["⌘Z"],
        note: "戻るのは、この画面での編集だけです",
      },
      { action: "やり直す", keys: ["Ctrl+Y", "Ctrl+Shift+Z"], mac: ["⇧⌘Z"] },
      { action: "単語ごとに動く", keys: ["Ctrl+←→"], mac: ["⌥←→"] },
      { action: "本文の先頭、末尾に動く", keys: ["Ctrl+Home", "Ctrl+End"], mac: ["⌘↑↓"] },
      {
        action: "タイトルから本文に移る",
        keys: ["線の下をクリック"],
        note: "矢印キー、Enter、文字の削除、範囲選択では、タイトルと本文の間をまたぎません。戻るときは、タイトルをクリックします",
      },
    ],
  },
];

const Keys = ({ keys }: { keys: string[] }) =>
  keys.map((key) => (
    <div key={key}>
      <kbd>{key}</kbd>
    </div>
  ));

export function KeysHelp() {
  useEffect(() => {
    document.title = "操作のヘルプ - memori";
  }, []);

  return (
    <main className="help">
      <h1>操作のヘルプ</h1>
      <p>
        行の操作は、何行か選んでいれば、まとめて働きます。<Link href={HELP_PATH}>記法のヘルプ</Link>
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">操作</th>
            <th scope="col">Windows など</th>
            <th scope="col">Mac</th>
          </tr>
        </thead>
        {GROUPS.map(({ name, rows }) => (
          <tbody key={name}>
            <tr>
              <th scope="rowgroup" colSpan={3}>
                {name}
              </th>
            </tr>
            {rows.map(({ action, keys, mac, note }) => (
              <tr key={action}>
                <td>
                  {action}
                  {note && <small>{note}</small>}
                </td>
                <td colSpan={mac ? 1 : 2}>
                  <Keys keys={keys} />
                </td>
                {mac && (
                  <td>
                    <Keys keys={mac} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </main>
  );
}
