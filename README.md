# memori

Cloudflare 上で動く、Scrapbox 風のノートアプリ。ページ同士を `[リンク]` でつなぎながら書いていく。

## 技術スタック

### 使っているもの

| 領域 | 技術 | 役割 |
|---|---|---|
| 言語 | TypeScript | 記法パーサーなどをブラウザと Worker で共有する |
| 画面 | React + Vite | 一覧やページの画面。ルーティングは `src/router.ts` に自前で持つ |
| エディター | CodeMirror 6 | カーソルのある行だけ記法を見せる編集画面 |
| API | Cloudflare Workers + Hono | `/api/*`。静的ファイルも同じ Worker から配信する |
| DB | Cloudflare D1(SQLite) | ページ本文とリンク。ORM は使わず SQL を直接書く |
| 全文検索 | D1 の FTS5 | 日本語は2文字ずつに分けて索引に入れる |
| 画像 | Cloudflare R2 | アップロードした画像。バケットは公開せず、Worker を通して配信する |
| ログイン | Cloudflare Access | 許可したメールアドレスの人だけが入れる。アプリ側に登録やログインの機能は無い |
| テスト | Vitest / Playwright | 単体テスト / 実際の Worker と D1 を動かすブラウザテスト |
| 開発・デプロイ | cf CLI + Workers Builds | `main` への push で自動デプロイ |

### 入れる予定のもの

| 領域 | 技術 |
|---|---|
| 同時編集 | Durable Objects + Yjs |

## 動かす

```bash
npm install
npm run dev
```

| コマンド | 内容 |
|---|---|
| `npm run dev` | ローカル DB を用意して開発サーバーを起動 |
| `npm test` | 単体テスト |
| `npm run e2e` | ブラウザテスト(初回は `npx playwright install chromium`) |
| `npm run build` | 型チェックとビルド |
| `npx cf d1 migrations create <説明>` | DB の変更を `migrations/` に追加 |

## デプロイ

`main` に push すると、Cloudflare Workers Builds が単体テスト、ビルド、DB のマイグレーション、デプロイを順に行う。途中で失敗したら反映されない。
Worker の設定は `cloudflare.config.ts`、ビルドコマンドは Cloudflare のダッシュボード側(Settings > Builds)にある。

## 使える人

Cloudflare Access のアプリ「memori」で許可したメールアドレスの人だけが使える。人を増やすときは、そのポリシーにメールアドレスを足す。プロジェクトとページは、作った本人にだけ見える。

- Worker は、Access が付けるトークンの署名を毎回確かめ、メールアドレスを `projects.user_id` に使う。同じ人のメールアドレスが変わると、前のプロジェクトは見えなくなる
- Access のチーム名やアプリを変えたら、`worker/access.ts` の `ISSUER` と `AUDIENCE` も変える。合っていないと誰も使えない
- 手元(`localhost`)では Access を通らず、`dev@localhost` という人として扱う。Cookie の `dev_user` で別の人に切り替えられる

## 構成

- `src/syntax.ts` 記法パーサー。UI に依存せず、Worker でも使う
- `src/search.ts` 全文検索のための文字列の分割と、検索式の組み立て
- `src/project.ts` プロジェクト名の決まり
- `src/image.ts` アップロードした画像の種類、大きさ、URL の決まり
- `src/types.ts` ブラウザと Worker でやりとりするデータの型
- `src/editor/` CodeMirror 6 のエディター
  - `link.ts` Ctrl+K(Mac は ⌘K)と、スマホの [ ] ボタンでリンクを作る
  - `images.ts` 画像の貼り付け、ドラッグ、アップロード中の表示
- `src/PageBox.tsx` ヘッダーの入力欄。検索と、新しいページのタイトルの入力を兼ねる
- `src/pages/` 一覧とページの画面
  - `NotationHelp.tsx` 記法のヘルプ(`/?help`)。プロジェクトの一覧のボタンから開く。記法を変えたらここも直す
  - `saver.ts` 自動保存。まとめ送り、再試行、競合の検出
- `worker/` API
  - `access.ts` Cloudflare Access のトークンから、使っている人を確かめる
  - `projects.ts` プロジェクトの一覧、作成、名前の変更、削除。URL のプロジェクトを使ってよい人か確かめる
  - `pages.ts` ページの読み書き。必ず URL のプロジェクトのものに絞る。タイトルを打ち終えたら、リンク元も書き換える
  - `images.ts` 画像の保存、配信、削除
  - `search.ts` 全文検索。索引の更新もここで行う
- `migrations/` D1 のテーブル定義

## プロジェクト

- ページのまとまり。URL は `/プロジェクト名/ページ名`。リンク、2 hop リンク、補完、検索、タイトルの重複の確認は、同じプロジェクトの中だけで働く
- プロジェクト名は URL に入るので、ほかの人のものとも重複できない
- 名前の変更と削除は、プロジェクトの「設定」から行う。名前を変えると、前の名前の URL は開けなくなる。削除すると中のページと画像もすべて消える
- 今は作った本人だけが使える。共有を作るときは、`worker/projects.ts` の `requireProject`、`canUseProject`、`listProjects` の条件を広げる
- プロジェクトができる前の `/p/ページ名` は、最初のプロジェクトのページとして開く

## 画像

- エディターへの貼り付け、ドラッグ、「画像を追加」ボタンで入れる。PNG、JPEG、GIF、WebP、AVIF で、1枚 20MB まで。元のファイルをそのまま保存する
- R2 のバケット `memori-images` に `プロジェクトの ID/ファイル名` で置く。プロジェクトの名前を変えても URL は変わらない
- 本文には `[/api/images/プロジェクトの ID/ファイル名]` と書く。プロジェクトを使える人だけが見られる
- ページや本文から画像を消しても、R2 には残る(ほかのページで使われているかもしれないため)。プロジェクトを削除すると、中の画像もすべて消える。別のプロジェクトに貼った記法も、元のプロジェクトを消すと見えなくなる

## 全文検索

- ヘッダーの入力欄から、開いているプロジェクトのページのタイトルと本文を探す。空白で区切った言葉をすべて含むページが出る
- 大文字小文字と全角半角は区別しない。記号は書いてあるとおりに探すので、`全文[検索]` は「全文検索」では見つからない
- 索引は保存のたびには書かず、前回の検索より後に変わったページだけを検索の直前に書く。D1 の書き込み行数と CPU 時間を抑えるため。以前からあるページも、最初の検索で索引に入る
- 1ページのうち、索引に入るのは先頭の10万文字まで
- 索引の作り方(`src/search.ts` の `toIndex`)を変えたら、`page_search_state` を空にするマイグレーションを足して作り直す
- FTS5 の仮想テーブルがあると、D1 の通常のエクスポートは使えない。SQLite 用の形式(`wrangler d1 export --compatibility sqlite3_cli_only`)なら書き出せるが、D1 には戻せない

## 予定

- [x] エディターの試作
- [x] ページの保存、一覧、リンク、2 hop リンク
- [x] タイトル変更時に、リンク元も書き換える
- [x] 全文検索
- [x] プロジェクト
- [x] プロジェクトの名前の変更、削除
- [ ] プロジェクトの共有
- [ ] 同時編集
- [x] 画像のアップロード
- [ ] Scrapbox の JSON インポート、公開ページ
