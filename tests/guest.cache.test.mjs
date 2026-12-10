// Guest-side caching: which responses may be stored, for how long, and that an owner's change is seen by
// the very next guest. Unit tests run against worker/index.js and worker/publicCache.js with a fake
// Cache API; the route tests use the auth harness (real Worker, local D1, Cache API from miniflare).
import test from "node:test";
import assert from "node:assert/strict";
import worker, { privateUnlessPublic } from "../worker/index.js";
import { cachedPublic, PUBLIC_BROWSER_CACHE } from "../worker/publicCache.js";
import { json } from "../worker/http.js";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

/* ----------------------------------------------------------- header classes */

const assets = { ASSETS: { fetch: async () => new Response("x", { status: 200, headers: { "cache-control": "public, max-age=0, must-revalidate" } }) } };
const cacheOf = async (path) => (await worker.fetch(new Request(`https://cornerqr.in${path}`), assets, {})).headers;

test("hashed assets are immutable, HTML always revalidates, staff pages are never stored", async () => {
  assert.equal((await cacheOf("/assets/main-Dts058rE.js")).get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal((await cacheOf("/assets/main-BuByJw8P.css")).get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal((await cacheOf("/fonts/inter-latin.woff2")).get("cache-control"), "public, max-age=31536000, immutable");
  // Public images aren't hashed: a week, refreshed in the background, never immutable.
  for (const file of ["/img/phone-menu.webp", "/img/cup/coffee.webp", "/og.png", "/og/pricing.png", "/favicon.ico", "/apple-touch-icon.png"]) {
    assert.equal((await cacheOf(file)).get("cache-control"), "public, max-age=604800, stale-while-revalidate=86400", file);
  }
  for (const page of ["/", "/c/chai-kona/t/3", "/c/chai-kona/menu", "/qr-code-menu"]) {
    assert.equal((await cacheOf(page)).get("cache-control"), "no-cache", page);
  }
  for (const page of ["/operator", "/c/chai-kona/admin", "/c/chai-kona/owner"]) {
    assert.equal((await cacheOf(page)).get("cache-control"), "private, no-store", page);
  }
  // The caching change keeps the security headers on every class.
  for (const page of ["/assets/main-Dts058rE.js", "/", "/operator"]) {
    const headers = await cacheOf(page);
    assert.ok(headers.get("content-security-policy").includes("frame-ancestors 'none'"), page);
    assert.equal(headers.get("x-frame-options"), "DENY", page);
  }
});

test("API JSON is private and never stored by default", () => {
  assert.equal(json({ ok: true }).headers.get("cache-control"), "private, no-store");
});

test("the Worker keeps a deliberately public API answer public, and seals everything else", () => {
  const out = (headers) => privateUnlessPublic(new Response("x", { headers })).headers.get("cache-control");
  assert.equal(out({ "cache-control": PUBLIC_BROWSER_CACHE }), PUBLIC_BROWSER_CACHE, "the guest menu");
  assert.equal(out({ "cache-control": "public, max-age=31536000, immutable" }), "public, max-age=31536000, immutable", "a menu photo");
  assert.equal(out({}), "private, no-store", "no header");
  assert.equal(out({ "cache-control": "no-store" }), "private, no-store");
  assert.equal(out({ "cache-control": "publicity" }), "private, no-store");
  assert.equal(out({ "cache-control": "public, max-age=60", "set-cookie": "a=b" }), "private, no-store", "a cookie is never public");
});

/* ------------------------------------------------------- the public cache */

function fakeCache() {
  const store = new Map();
  return {
    store,
    match: async (key) => (store.has(key.url) ? store.get(key.url).clone() : undefined),
    put: async (key, response) => void store.set(key.url, response.clone()),
  };
}

async function withCache(fn) {
  const cache = fakeCache();
  const before = globalThis.caches;
  globalThis.caches = { default: cache };
  try {
    return await fn(cache);
  } finally {
    globalThis.caches = before;
  }
}

const cafe = { id: 1, slug: "chai-kona", menu_version: 4 };
const menuUrl = "https://cornerqr.in/api/cafes/chai-kona/menu?table=3";

test("the guest menu is served from the cache with a short life and an ETag; the browser revalidates", () =>
  withCache(async (cache) => {
    let built = 0;
    const build = async () => (built += 1, json({ categories: [{ name: "Chai", n: built }] }));

    const first = await cachedPublic(new Request(menuUrl), cafe, "menu", build);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("x-public-cache"), "miss");
    assert.equal(first.headers.get("cache-control"), PUBLIC_BROWSER_CACHE);
    assert.match(first.headers.get("cache-control"), /max-age=0/);
    const etag = first.headers.get("etag");
    assert.match(etag, /^"[0-9a-f]{64}"$/);
    const stored = [...cache.store.values()][0];
    assert.equal(stored.headers.get("cache-control"), "public, s-maxage=30", "the edge copy lives 30 seconds");

    const second = await cachedPublic(new Request(menuUrl), cafe, "menu", build);
    assert.equal(second.headers.get("x-public-cache"), "hit");
    assert.equal(built, 1, "D1 was read once");
    assert.deepEqual(await second.json(), await first.json());

    const revalidated = await cachedPublic(new Request(menuUrl, { headers: { "if-none-match": etag } }), cafe, "menu", build);
    assert.equal(revalidated.status, 304);
    assert.equal(await revalidated.text(), "");
    assert.equal(revalidated.headers.get("etag"), etag);
  }));

test("an owner change (a new menu_version) is never answered from the old entry", () =>
  withCache(async () => {
    let price = 5000;
    const build = async () => json({ price });
    await cachedPublic(new Request(menuUrl), cafe, "menu", build);
    price = 6000;
    const after = await cachedPublic(new Request(menuUrl), { ...cafe, menu_version: 5 }, "menu", build);
    assert.equal(after.headers.get("x-public-cache"), "miss");
    assert.deepEqual(await after.json(), { price: 6000 });
  }));

test("a cached menu is never returned to a request with a cookie, an order token or Authorization", () =>
  withCache(async () => {
    await cachedPublic(new Request(menuUrl), cafe, "menu", async () => json({ from: "cache" }));
    for (const [name, value] of [["cookie", "cc_owner_chai-kona=abc"], ["x-order-token", "t0k3n"], ["authorization", "Bearer x"]]) {
      const res = await cachedPublic(new Request(menuUrl, { headers: { [name]: value } }), cafe, "menu", async () => json({ from: "d1" }));
      assert.deepEqual(await res.json(), { from: "d1" }, name);
      assert.equal(res.headers.get("cache-control"), "private, no-store", name);
      assert.equal(res.headers.get("x-public-cache"), "bypass", name);
    }
  }));

test("errors are never cached; tables and cafés have their own entries", () =>
  withCache(async (cache) => {
    const missing = await cachedPublic(new Request(menuUrl), cafe, "menu", async () => json({ error: "no table" }, 404));
    assert.equal(missing.status, 404);
    assert.equal(cache.store.size, 0);
    await cachedPublic(new Request(menuUrl), cafe, "menu", async () => json({ table: 3 }));
    const other = await cachedPublic(new Request(menuUrl.replace("table=3", "table=4")), cafe, "menu", async () => json({ table: 4 }));
    assert.deepEqual(await other.json(), { table: 4 });
    const otherCafe = await cachedPublic(new Request(menuUrl), { id: 2, slug: "other", menu_version: 4 }, "menu", async () => json({ cafe: 2 }));
    assert.deepEqual(await otherCafe.json(), { cafe: 2 });
  }));

/* ---------------------------------------------------- the real routes */

const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
let alive = false;
try {
  alive = (await fetch(`${AUTH}/api/health`)).status < 600;
} catch {
  alive = false;
}
const skip = !alive && "auth harness not running";

const send = (method, path, body, headers = {}) =>
  fetch(`${AUTH}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: AUTH, "cf-connecting-ip": "203.0.113.17", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function owner(serviceMode = "counter") {
  const cafe = await (await send("POST", "/seed", { serviceMode })).json();
  const login = await send("POST", `/api/cafes/${cafe.slug}/admin/login`, { password: HARNESS_OWNER_PASSWORD });
  assert.equal(login.status, 200);
  assert.equal(login.headers.get("cache-control"), "private, no-store", "a response that sets a cookie is never stored");
  const cookie = String(login.headers.get("set-cookie") || "").split(";")[0];
  const session = await send("GET", `/api/cafes/${cafe.slug}/admin/session`, undefined, { cookie });
  assert.equal(session.headers.get("cache-control"), "private, no-store", "owner session and CSRF token");
  const { csrfToken } = await session.json();
  return { cafe, headers: { cookie, "x-csrf-token": csrfToken } };
}

test("an owner's change is in the very next guest menu, settings included", { skip }, async () => {
  const { cafe, headers } = await owner();
  const base = `/api/cafes/${cafe.slug}`;
  const guestItem = async () => {
    const res = await send("GET", `${base}/menu`);
    assert.equal(res.headers.get("cache-control"), PUBLIC_BROWSER_CACHE);
    const menu = await res.json();
    return { state: res.headers.get("x-public-cache"), item: menu.categories.flatMap((c) => c.items).find((i) => i.id === cafe.itemId) };
  };
  try {
    assert.equal((await guestItem()).state, "miss");
    const warm = await guestItem();
    assert.equal(warm.state, "hit", "the second guest is served from the cache");
    assert.equal(warm.item.available, true);

    // Marked out, then a price change: each is visible to the next guest at once.
    assert.equal((await send("PATCH", `${base}/admin/menu/${cafe.itemId}`, { available: false }, headers)).status, 200);
    const out = await guestItem();
    assert.equal(out.state, "miss");
    assert.equal(out.item.available, false);
    assert.equal((await send("PATCH", `${base}/admin/menu/${cafe.itemId}`, { available: true, priceCents: 12345 }, headers)).status, 200);
    assert.equal((await guestItem()).item.priceCents, 12345);

    // The café's settings: a rename shows in the next /config.
    const config = async () => (await send("GET", `${base}/config`)).json();
    await config();
    assert.equal((await send("PATCH", `${base}/admin/settings`, { cafeName: "Renamed Café" }, headers)).status, 200);
    assert.equal((await config()).cafe.name, "Renamed Café");

    // A signed-in owner looking at their own menu never gets the shared copy.
    const own = await send("GET", `${base}/menu`, undefined, { cookie: headers.cookie });
    assert.equal(own.headers.get("x-public-cache"), "bypass");
    assert.equal(own.headers.get("cache-control"), "private, no-store");

    // A request without an owner session cannot bust the cache.
    await guestItem();
    assert.equal((await send("PATCH", `${base}/admin/menu/${cafe.itemId}`, { available: false })).status, 401);
    assert.equal((await guestItem()).state, "hit");
  } finally {
    await send("POST", "/clean", { slug: cafe.slug });
  }
});

test("private routes are never stored: admin, orders and their tokens, loyalty, sales", { skip }, async () => {
  const { cafe, headers } = await owner();
  const base = `/api/cafes/${cafe.slug}`;
  try {
    const placed = await send("POST", `${base}/orders`, { items: [{ itemId: cafe.itemId, qty: 1 }], paymentMethod: "counter" }, { "idempotency-key": `cache-${Date.now()}` });
    const order = await placed.json();
    const responses = {
      "create order": placed,
      "read order": await send("GET", `${base}/orders/${order.order && order.order.id}`, undefined, { "x-order-token": order.trackToken || "x" }),
      "admin orders": await send("GET", `${base}/admin/orders`, undefined, headers),
      "admin menu": await send("GET", `${base}/admin/menu`, undefined, headers),
      "admin settings": await send("GET", `${base}/admin/settings`, undefined, headers),
      "admin loyalty": await send("GET", `${base}/admin/loyalty`, undefined, headers),
      sales: await send("GET", `${base}/admin/sales`, undefined, headers),
      "sales export": await send("GET", `${base}/admin/sales.csv`, undefined, headers),
      "loyalty card": await send("POST", `${base}/loyalty/card`, { phone: "9876543210" }),
      "operator session": await send("GET", "/api/operator/session"),
    };
    for (const [name, res] of Object.entries(responses)) {
      assert.equal(res.headers.get("cache-control"), "private, no-store", `${name} (${res.status})`);
    }
  } finally {
    await send("POST", "/clean", { slug: cafe.slug });
  }
});
