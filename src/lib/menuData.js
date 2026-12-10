import { api, cafeSlug } from "./api.js";
import { loadSiteConfig } from "./config.js";
import { saveCache } from "./bootData.js";

// The guest menu, held in memory for a short while so going from the menu to an order and back does
// not fetch it again. 30 seconds matches the Worker's own menu cache: an item the owner marks out never
// shows as available here for longer than that, and the server re-checks every item and price when an
// order is placed anyway.
export const MENU_MEMORY_MS = 30 * 1000;
const menus = new Map(); // "<slug>|/api/menu?table=N" → { at, request }

// `fresh` skips the memory (a guest's "Try again"). A failed request is never kept.
export function loadMenu(path, { fresh = false, now = Date.now() } = {}) {
  const key = `${cafeSlug() || ""}|${path}`;
  const held = menus.get(key);
  if (!fresh && held && now - held.at < MENU_MEMORY_MS) return held.request;
  const request = api(path);
  menus.set(key, { at: now, request });
  request.then((menu) => saveCache(cafeSlug() || "", { path, menu }), () => {});
  request.catch(() => {
    if (menus.get(key)?.request === request) menus.delete(key);
  });
  return request;
}

// A table QR (/c/<slug>/t/<n>, or /c/<slug>/menu?table=<n>) needs the café's settings and that table's menu. Both requests start at
// once instead of the menu waiting for the settings. If the café turns out to be counter-service, the
// page asks for the plain menu instead and this one is simply not used.
export function prefetchGuestData(pathname, search = "") {
  const table =
    /^\/c\/[a-z0-9-]+\/t\/([0-9]{1,6})\/?$/.exec(pathname)?.[1] ||
    (/^\/c\/[a-z0-9-]+\/menu\/?$/.test(pathname) && /^[0-9]{1,6}$/.exec(new URLSearchParams(search).get("table") || "")?.[0]);
  if (!table) return;
  loadSiteConfig().catch(() => {});
  loadMenu(`/api/menu?table=${encodeURIComponent(table)}`).catch(() => {});
}
