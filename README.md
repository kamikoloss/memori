# memori

Cloudflare 上で動く、Scrapbox 風のノートアプリ。ページ同士を `[リンク]` でつなぎながら書いていく。

公開先: <https://memori.gloxi.workers.dev>

## 技術スタック

### 使っているもの

| 領域 | 技術 | 役割 |
|---|---|---|
| 言語 | TypeScript | 記法パーサーなどをブラウザと Worker で共有する |
| 画面 | React + Vite | 一覧やページの画面。ルーティングは `src/router.ts` に自前で持つ |
| エディター | CodeMirror 6 | カーソルのある行だけ記法を見せる編集画面 |
| API | Cloudflare Workers + Hono | `/api/*`。静的ファイルも同じ Worker から配信する |
| DB | Cloudflare D1(SQLite) | ページ本文とリンク。ORM は使わず SQL を直接書く |
| ログイン | パスキー(SimpleWebAuthn) | パスワードを持たない。セッションは D1 に保存 |
| テスト | Vitest / Playwright | 単体テスト / 実際の Worker と D1 を動かすブラウザテスト |
| 開発・デプロイ | cf CLI + Workers Builds | `main` への push で自動デプロイ |

### 入れる予定のもの

| 領域 | 技術 |
|---|---|
| 同時編集 | Durable Objects + Yjs |
| 画像 | R2 |
| 全文検索 | D1 の FTS5(日本語は2文字ずつに分割) |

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

パスキーは登録したときのドメインでしか使えない。公開先のドメインを変えると、登録済みの人がログインできなくなるので注意する。

## 構成

- `src/syntax.ts` 記法パーサー。UI に依存せず、Worker でも使う
- `src/types.ts` ブラウザと Worker でやりとりするデータの型
- `src/editor/` CodeMirror 6 のエディター
- `src/pages/` 一覧とページの画面
  - `saver.ts` 自動保存。まとめ送り、再試行、競合の検出
- `worker/` API
  - `auth.ts` 登録、ログイン、セッション
  - `pages.ts` ページの読み書き。必ずログイン中の人のものに絞る。タイトルを打ち終えたら、リンク元も書き換える
- `migrations/` D1 のテーブル定義

## 予定

- [x] エディターの試作
- [x] ページの保存、一覧、リンク、2 hop リンク
- [x] ユーザー登録
- [x] タイトル変更時に、リンク元も書き換える
- [ ] 同時編集
- [ ] 画像、検索
- [ ] Scrapbox の JSON インポート、公開ページ
