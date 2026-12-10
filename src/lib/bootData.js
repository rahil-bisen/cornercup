// The guest menu's first data, available before any request: the café settings and menu the Worker
// embedded in the page (<script type="application/json" id="cq-boot">, worker/boot.js), or else the
// copy this phone saved on its last visit. Either is shown at once and then refreshed from the API, so
// a stale price or sold-out state lasts only until that answer lands, and the server re-checks every
// item and price when an order is placed anyway.
//
// Shape (both sources): { slug, config, menus: { "/api/menu?table=1": payload, ... } }.
const CACHE_VERSION = 1;
const MAX_MENUS = 4; // a few tables per café is plenty; the oldest is dropped
const cacheKey = (slug) => `cq_menu_cache:${slug}`;

function valid(entry, slug) {
  return Boolean(
    entry &&
      entry.slug === slug &&
      entry.config &&
      typeof entry.config === "object" &&
      entry.menus &&
      typeof entry.menus === "object"
  );
}

// Parsed once per page load. Missing, corrupt or another café's: null, and the page uses the API.
let boot;
export function readBoot(slug, doc = typeof document === "undefined" ? null : document) {
  if (boot === undefined) {
    boot = null;
    try {
      const text = doc && doc.getElementById("cq-boot")?.textContent;
      if (text) boot = JSON.parse(text);
    } catch {
      boot = null;
    }
  }
  return valid(boot, slug) ? boot : null;
}

// For tests: forget the parsed boot data.
export function resetBoot() {
  boot = undefined;
}

function store() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readCache(slug) {
  try {
    const entry = JSON.parse(store()?.getItem(cacheKey(slug)) || "null");
    return entry && entry.v === CACHE_VERSION && valid(entry, slug) ? entry : null;
  } catch {
    return null;
  }
}

// Saves what the API just answered, so the next visit shows it instantly.
export function saveCache(slug, { config, path, menu }) {
  if (!slug) return;
  const s = store();
  if (!s) return;
  try {
    const entry = readCache(slug) || { v: CACHE_VERSION, slug, config: null, menus: {}, order: [] };
    if (config) entry.config = config;
    if (path && menu) {
      entry.order = (entry.order || []).filter((p) => p !== path).concat(path);
      entry.menus[path] = menu;
      while (entry.order.length > MAX_MENUS) delete entry.menus[entry.order.shift()];
    }
    entry.savedAt = Date.now();
    if (entry.config) s.setItem(cacheKey(slug), JSON.stringify(entry));
  } catch {
    /* storage full or blocked: the next visit just waits for the API */
  }
}

// What to show before the API answers: the page's own boot data first (fresh from the server), then
// this phone's saved copy.
export function initialConfig(slug) {
  return readBoot(slug)?.config || readCache(slug)?.config || null;
}

export function initialMenu(slug, path) {
  return readBoot(slug)?.menus?.[path] || readCache(slug)?.menus?.[path] || null;
}
