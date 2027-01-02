# DB の設計

Cloudflare D1(SQLite)に置くテーブルの、今の形。`migrations/` をすべて当てた結果をまとめたもので、テーブルを変えたらここも直す。

```mermaid
erDiagram
  users ||--o{ projects : "user_id"
  projects ||--o{ pages : "project_id"
  pages ||--o{ links : "page_id"
  pages ||--o{ project_links : "page_id"
  pages ||--o| page_rooms : "page_id"
  pages ||--o| page_search_state : "page_id"
  page_search_state ||--o| page_search : "id = rowid"
```

- ページを消すと、`links`、`project_links`、`page_rooms`、`page_search_state` の行も一緒に消える(`ON DELETE CASCADE`)
- プロジェクトを消すときは、Worker が先に画像とページを消す
- 時刻はすべて、1970年からのミリ秒
- 画像の本体は DB ではなく R2(`memori-files`)にある。同時編集中の内容は Durable Object にもあるが、正しい内容は DB の `pages`

## users

使える人。ログインは Cloudflare Access に任せ、パスワードなどは持たない。

| 列 | 中身 |
|---|---|
| `id` | ユーザーの ID。変わらない |
| `email` | Access のトークンに入っているメールアドレス(小文字)。重複しない |
| `role` | `admin`(管理者)か `member` |
| `active` | 1 は使える人、0 は外した人。プロジェクトを残しておくため、外しても行は消さない |
| `created_at` | 追加した時刻 |

## projects

ページのまとまり。

| 列 | 中身 |
|---|---|
| `id` | プロジェクトの ID。名前を変えても変わらない。画像の URL にも使う |
| `name` | 名前。URL に使う |
| `name_key` | 大文字小文字の違いを無視して照合するためのキー。ほかの人のものとも重複しない |
| `user_id` | 持ち主の `users.id`。DB の外部キーにはなっていない |
| `link_keys` | 名前を変えたあと、リンク元の書き換えが終わっていない以前の `name_key`(JSON の配列) |
| `publish` | 公開の範囲。`private`(初めの値)、`selected`(`pages.selected` が 1 のページだけ)、`public` |
| `created_at` | 作った時刻 |

## pages

| 列 | 中身 |
|---|---|
| `id` | ページの ID(UUID)。ブラウザ側で決める |
| `project_id` | プロジェクトの ID。空なら、持ち主のいない古いページで、誰からも見えない |
| `title` | 1行目からリンクの `[ ]` を除いた、ページの名前 |
| `title_key` | 大文字小文字や空白の違いを無視して照合するためのキー。同じプロジェクトの中では重複しない |
| `text` | 本文の全体。1行目がタイトル |
| `excerpt` | カードに出す抜粋 |
| `image` | 本文の最初の画像の URL。無ければ空 |
| `version` | 保存のたびに 1 増える。古い内容での上書きを防ぐために使う |
| `link_titles` | リンク元の本文に残っている可能性のある、このページの名前(JSON の配列)。今の名前だけなら、書き換えは終わっている |
| `selected` | 1 なら、`projects.publish` が `selected` のときに公開する |
| `created_at` `updated_at` | 作った時刻と、最後に保存した時刻 |

## links

同じプロジェクトの中のリンク。保存のたびに、本文から作り直す。

| 列 | 中身 |
|---|---|
| `page_id` | リンクを書いたページ |
| `target_key` | リンク先の `title_key` |
| `target_title` | 本文に書いてあるとおりのリンク先の名前 |

リンク先は ID ではなく名前で持つので、まだ無いページにもリンクできる。

## project_links

`[/プロジェクト名/ページ名]` のリンク。

| 列 | 中身 |
|---|---|
| `page_id` | リンクを書いたページ |
| `project_key` | リンク先のプロジェクトの `name_key` |
| `target_key` `target_title` | リンク先のページ。`[/プロジェクト名]` だけなら、どちらも空の文字列 |

リンク先のプロジェクトがあるか、見てよい人かは、読むときに決める。

## page_search と page_search_state

全文検索の索引(FTS5)と、どの版まで索引に入れたかの記録。

| テーブル | 列 | 中身 |
|---|---|---|
| `page_search` | `project_id` `title` `body` | 2文字ずつに分けた文字列。元の文字列は持たない |
| `page_search_state` | `id` | `page_search` の `rowid` |
| | `page_id` | ページの ID |
| | `version` | 索引に入れたときの `pages.version` |

索引は保存のときではなく、検索の直前に、変わったページの分だけを書く。

## page_rooms

同時編集の部屋(Durable Object)に内容を残しているページ。列は `page_id` だけ。DB の本文を書き換えたときなどに、知らせる部屋を絞るために使う。

## unused_files

どのページからも使われていないと、毎日の確認で分かったファイル。次の確認でもまだあれば、R2 から消す。

| 列 | 中身 |
|---|---|
| `file` | ファイル名 |
| `since` | 最初に見つけた確認の時刻 |

使っている本文が保存されると、その行は消える。

## draft_files

タイトルが空や重複のために、まだ `pages` に保存できていない本文が使っているファイル。毎日の確認で消さないために残す。保存できるか、変更が捨てられると消える。

| 列 | 中身 |
|---|---|
| `page_id` | ページの ID。まだ `pages` に無いこともあるので、外部キーにはしていない |
| `files` | ファイル名を改行でつないだもの |

## published

公開用のバケット(`memori-public`)に置いたもの。置く前に行を作り、消した後に行を消すので、バケットにあるものは必ずここに載っている。

| 列 | 中身 |
|---|---|
| `key` | バケットでのキー。`プロジェクト名/ページ名`、`プロジェクト名`(一覧)、`assets/ファイル名` |
| `hash` | 何から作ったか。変わっていれば作り直す。空は、置いている途中 |
| `files` | ページが使っている画像の、`memori-files` でのキー(JSON の配列) |

## publish_lock

書き出しを同時に1つしか動かさないための印。行は1つだけで、`until` の時刻までは `token` の書き出しが動いている。

## memos

受け取ったメモの ID。列は `id` だけ。応答が届かずに送り直されたメモを、二重に入れないために残す。
