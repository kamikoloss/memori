// public/manifest.webmanifest を作る。アイコンや項目を変えたら `node scripts/manifest.mjs` を実行する。
// アイコンを別のファイルにすると、Android の Chrome は Cookie を付けずに取りに行き、Access に止められるので、
// PNG をそのまま埋め込む。APK に入る文字列には長さの上限(約32KB)があるので、絵は単純にしておく
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const INK = "#26282c";
const PAPER = "#ffffff";
const ACCENT = "#1668b8";

const bracket = (x, dir) => `M${x + 9 * dir} 27H${x}V73H${x + 9 * dir}`;
const app = `<path d="${bracket(25, 1)}${bracket(75, -1)}" fill="none" stroke="${INK}" stroke-width="7"/>
  <path d="M41 42H59M41 58H53" stroke="${ACCENT}" stroke-width="7"/>`;
const plus = `<path d="M50 28V72M28 50H72" stroke="${ACCENT}" stroke-width="8"/>`;
const svg = (body, { radius = 0, scale = 1 }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" style="display:block" shape-rendering="crispEdges">
  <rect width="100" height="100" rx="${radius}" fill="${PAPER}"/>
  <g transform="translate(50 50) scale(${scale}) translate(-50 -50)">${body}</g></svg>`;

const browser = await chromium.launch();
async function png(body, size, options) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0">${svg(body, options)}`);
  const data = await page.screenshot({ omitBackground: true });
  await page.close();
  return `data:image/png;base64,${data.toString("base64")}`;
}
const icon = async (body, size, purpose, options) => ({
  src: await png(body, size, options),
  sizes: `${size}x${size}`,
  type: "image/png",
  purpose,
});

const manifest = {
  id: "/",
  name: "memori",
  short_name: "memori",
  lang: "ja",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: PAPER,
  theme_color: PAPER,
  icons: [
    await icon(app, 192, "any", { radius: 18 }),
    await icon(app, 512, "any", { radius: 18 }),
    // 端末が丸などに切り抜くので、絵を中央の 80% に収める
    await icon(app, 512, "maskable", { scale: 0.9 }),
  ],
  shortcuts: [
    {
      name: "メモを書く",
      url: "/?memo",
      icons: [await icon(plus, 192, "any", { radius: 50 })],
    },
  ],
  // GET の共有は action のクエリを置き換えるので、値の名前で見分ける(src/router.ts の MEMO_PARAMS)
  share_target: {
    action: "/",
    method: "GET",
    enctype: "application/x-www-form-urlencoded",
    params: { title: "memo-title", text: "memo", url: "memo-url" },
  },
};
await browser.close();
writeFileSync(
  new URL("../public/manifest.webmanifest", import.meta.url),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
