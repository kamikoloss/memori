// メモの入力画面だけを、つながらないときやログインが切れたときにも開けるようにする。
// 古い画面が残らないよう、つながるときは必ず最新を使い、ほかの画面と API には手を出さない
const CACHE = "memo";
const SHELL = "/";
const TIMEOUT = 3000;
const PARAMS = ["memo-title", "memo", "memo-url"]; // src/router.ts の MEMO_PARAMS と同じ

const isHtml = (res) => res.headers.get("Content-Type")?.startsWith("text/html");

/** 最新の画面を取ってきて、使うファイルごと残す。ログインが切れていれば例外になる */
async function latest(event) {
  // この印があると、Access はログイン画面に転送せず 401 を返す
  const headers = { "X-Requested-With": "XMLHttpRequest" };
  const res = await fetch(SHELL, { headers, cache: "no-cache" });
  if (!res.ok || res.redirected || !isHtml(res)) throw new Error(`画面を取得できません (${res.status})`);
  event.waitUntil(keep(res.clone()).catch(() => {}));
  return res;
}

async function keep(res) {
  const html = await res.clone().text();
  const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  const cache = await caches.open(CACHE);
  await Promise.all(
    files.map(async (file) => {
      if (await cache.match(file)) return;
      const asset = await fetch(file);
      // 無いファイルには、画面の HTML が返ってくる
      if (!asset.ok || asset.redirected || isHtml(asset)) throw new Error(`${file} を取得できません`);
      await cache.put(file, asset);
    }),
  );
  await cache.put(SHELL, res);
  for (const { url } of await cache.keys()) {
    const { pathname } = new URL(url);
    if (pathname !== SHELL && !files.includes(pathname)) await cache.delete(url);
  }
}

async function memoScreen(event) {
  const fresh = latest(event);
  const kept = await caches.match(SHELL);
  // 残っていなければ、ふつうに開く。ログインが切れていれば Access のログイン画面になる
  if (!kept) return fresh.catch(() => fetch(event.request));
  const late = new Promise((resolve) => setTimeout(resolve, TIMEOUT, kept));
  return Promise.race([fresh.catch(() => kept), late]);
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(fetch(SHELL).then((res) => (res.ok && !res.redirected ? keep(res) : undefined)));
});

self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname, searchParams } = new URL(request.url);
  if (origin !== location.origin || request.method !== "GET") return;
  if (request.mode === "navigate") {
    const isMemo = pathname === "/" && PARAMS.some((name) => searchParams.has(name));
    // login が付いているのは、ログインし直すとき。サーバーまで届かせる
    if (isMemo && !searchParams.has("login")) event.respondWith(memoScreen(event));
  } else if (pathname.startsWith("/assets/")) {
    // ファイル名に内容のハッシュが入っているので、残してあるものが古いことはない
    event.respondWith(caches.match(request).then((res) => res ?? fetch(request)));
  }
});
