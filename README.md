# memori

Cloudflare 上で動く、Scrapbox 風のノートアプリ。いまはエディター単体の試作です。

## 動かす

```bash
npm install
npm run dev
```

| コマンド | 内容 |
|---|---|
| `npm test` | 記法パーサーの単体テスト |
| `npm run e2e` | ブラウザでのエディター操作テスト(初回は `npx playwright install chromium`) |
| `npm run build` | 型チェックとビルド |

## デプロイ

`main` に push すると、Cloudflare Workers Builds がテストとビルドを行い、成功したら <https://memori.gloxi.workers.dev> に反映する。
Worker の設定は `cloudflare.config.ts`、ビルドコマンドは Cloudflare のダッシュボード側(Settings > Builds)にある。

## 構成

- `src/syntax.ts` 記法パーサー。UI に依存せず、サーバーでも使える
- `src/editor/` CodeMirror 6 のエディター
  - `decorations.ts` 記法の表示切り替え、IME 変換中の制御、リンクのクリック
  - `commands.ts` 改行とインデント
  - `completion.ts` `[` の補完

## 予定

- [x] エディターの試作
- [ ] ページの保存、一覧、リンク、2 hop リンク(Workers + D1)
- [ ] 同時編集(Durable Objects + Yjs)
- [ ] 画像(R2)、検索、認証
- [ ] Scrapbox の JSON インポート、公開ページ
