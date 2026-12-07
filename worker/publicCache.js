import { captureException } from "@sentry/cloudflare";

// The guest menu and café settings (GET /api/cafes/:slug/menu and /config) are the same for every guest,
// so they are kept in the Workers Cache API for a short while instead of reading D1 on every QR scan.
//
// Freshness:
// - The key carries the café's menu_version. Every owner change bumps it (bumpMenuVersion, called from
//   worker/api.js after any signed-in owner write and any operator change to a café), so the very next
//   guest misses the cache and reads D1. Because the version lives in D1, this holds in every Cloudflare
//   data centre, not only the one the owner happened to reach (cache.delete would only purge that one).
// - Anything that changes without an owner write (the midnight "Today's menu" reopen, a deploy that
//   changes payment settings) is at most PUBLIC_TTL_S old.
// - The browser always revalidates (max-age=0) and gets a 304 when nothing changed (ETag).
// - Prices and availability are re-checked by the server when an order is placed, whatever the menu said.
//
// Never shared: a request carrying a cookie, an order token or an Authorization header is answered
// straight from D1 with `private, no-store`, so a signed-in owner previewing their menu always sees it
// live and nothing tied to a person can end up in the shared cache.
export const PUBLIC_TTL_S = 30;
export const PUBLIC_BROWSER_CACHE = "public, max-age=0, must-revalidate";

const PRIVATE = ["cookie", "authorization", "x-order-token"];

// `variant`: anything else the answer depends on (the deployment's payment settings for /config).
export async function cachedPublic(request, cafe, kind, build, variant = "") {
  if (PRIVATE.some((name) => request.headers.has(name))) {
    const response = await build();
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("x-public-cache", "bypass");
    return response;
  }

  const url = new URL(request.url);
  const table = kind === "menu" ? url.searchParams.get("table") || "" : "";
  const extra = variant ? (await sha256Hex(variant)).slice(0, 16) : "";
  const key = new Request(
    `${url.origin}/__public-cache/${kind}/${encodeURIComponent(cafe.slug)}/v${Number(cafe.menu_version) || 0}?table=${encodeURIComponent(table)}&d=${extra}`
  );
  const cache = globalThis.caches && globalThis.caches.default;

  let body = null;
  let etag = null;
  let headers = null;
  let status = "hit";
  const hit = cache ? await cache.match(key) : null;
  if (hit) {
    body = await hit.text();
    etag = hit.headers.get("etag");
    headers = new Headers(hit.headers);
  } else {
    status = "miss";
    const fresh = await build();
    // Errors (unknown table, a D1 hiccup) are never cached.
    if (fresh.status !== 200) return fresh;
    body = await fresh.text();
    etag = `"${await sha256Hex(body)}"`;
    headers = new Headers(fresh.headers);
    headers.set("etag", etag);
    // The Cache API keeps the entry for s-maxage; browsers ignore s-maxage.
    headers.set("cache-control", `public, s-maxage=${PUBLIC_TTL_S}`);
    if (cache) await cache.put(key, new Response(body, { status: 200, headers })).catch(() => {});
  }

  headers.set("cache-control", PUBLIC_BROWSER_CACHE);
  headers.set("x-public-cache", status);
  if (etag && request.headers.get("if-none-match") === etag) {
    headers.delete("content-type");
    headers.delete("content-length");
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { status: 200, headers });
}

// Called after an owner or operator change to this café. One indexed UPDATE.
export async function bumpMenuVersion(env, cafeId) {
  try {
    await env.DB.prepare("UPDATE cafes SET menu_version = menu_version + 1 WHERE id = ?").bind(cafeId).run();
  } catch (err) {
    // The change itself has already been saved; the cached menu then catches up within PUBLIC_TTL_S.
    console.error("Menu version bump failed", { cafeId, error: err && err.message ? err.message : String(err) });
    captureException(err);
  }
}

export async function bumpMenuVersionBySlug(env, slug) {
  try {
    await env.DB.prepare("UPDATE cafes SET menu_version = menu_version + 1 WHERE slug = ?").bind(String(slug).toLowerCase()).run();
  } catch (err) {
    console.error("Menu version bump failed", { error: err && err.message ? err.message : String(err) });
    captureException(err);
  }
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
