// The guest menu page (/c/<slug>/menu, /c/<slug>/t/<n>) arrives with its café settings and menu already
// in it, so a phone can draw the items without waiting for two more round trips. The data is exactly
// what the public GET /config and GET /menu routes answer to a guest with no cookie or token (the same
// handler, the same edge cache), so nothing private can end up in the page. If anything is slow or
// fails, the page is served without it and loads the way it always did.
import { ensureDb } from "./db.js";
import { handleApi } from "./api.js";
import { SLUG } from "./routes.js";

const MENU_PAGE = new RegExp(`^/c/(${SLUG})/(?:menu|t/([0-9]{1,6}))/?$`);
// A D1 read on a cache miss is well under this; past it the page goes out without the data.
export const BOOT_BUDGET_MS = 800;

export function bootTarget(url) {
  const match = MENU_PAGE.exec(url.pathname);
  if (!match) return null;
  const query = url.searchParams.get("table") || "";
  return { slug: match[1], table: match[2] || (/^[0-9]{1,6}$/.test(query) ? query : "") };
}

async function publicJson(env, ctx, origin, path, ip) {
  const target = new URL(path, origin);
  // A bare GET: no cookie, no order token, no Authorization, so it takes the shared public path. Only
  // the visitor's address is passed on, so the per-visitor read limit counts it like their own request.
  const headers = ip ? { "cf-connecting-ip": ip } : {};
  const response = await handleApi(new Request(target, { headers }), env, target, ctx);
  return response.status === 200 ? response.json() : null;
}

// { slug, config, menus: { "<the path the page will ask for>": menu } }, or null.
export async function loadBoot(env, ctx, url, ip = "") {
  const target = bootTarget(url);
  if (!target || !env.DB) return null;
  await ensureDb(env);
  const base = `/api/cafes/${target.slug}`;
  const query = target.table ? `?table=${target.table}` : "";
  const [config, menu] = await Promise.all([
    publicJson(env, ctx, url.origin, `${base}/config`, ip),
    publicJson(env, ctx, url.origin, `${base}/menu${query}`, ip),
  ]);
  if (!config) return null;
  return { slug: target.slug, config, menus: menu ? { [`/api/menu${query}`]: menu } : {} };
}

export function withinBudget(promise, ms = BOOT_BUDGET_MS) {
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  return Promise.race([
    promise.catch((err) => {
      console.error("Menu boot data skipped", err && err.message ? err.message : String(err));
      return null;
    }),
    late,
  ]).finally(() => clearTimeout(timer));
}

// JSON inside <script type="application/json">: only "<" can end the element early ("</script>",
// "<!--"), so every "<" is written as <, which JSON.parse reads back unchanged.
export function bootScript(data) {
  const json = JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<script type="application/json" id="cq-boot">${json}</script>`;
}

export function injectBoot(html, data) {
  if (!data || !html.includes("</head>")) return html;
  return html.replace("</head>", `${bootScript(data)}</head>`);
}
