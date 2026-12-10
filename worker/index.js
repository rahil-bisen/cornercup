import * as Sentry from "@sentry/cloudflare";
import { ensureDb } from "./db.js";
import { expireUnpaidOrders, handleApi } from "./api.js";
import { purgeExpiredRows } from "./cleanup.js";
import { winbackCron } from "./loyalty.js";
import { gatewayName, json, withSecurityHeaders as withHeaders } from "./http.js";
import { isAppPath, isStaticPath, notFoundResponse } from "./routes.js";
import { bootTarget, injectBoot, loadBoot, withinBudget } from "./boot.js";
import { isPrerenderedPath } from "./seo-routes.js";
import site from "../site.json" with { type: "json" };
import { scrubBreadcrumb, scrubEvent, scrubPath } from "../src/lib/scrub.js";

// One public address: www.<site> answers with a permanent redirect to the same path on the bare host,
// so guests, cookies and sessions all live on one origin.
const SITE_URL = site.siteUrl.replace(/\/+$/, "");
// Must match wrangler.jsonc "triggers".
const HOURLY_CRON = "0 * * * *";
const WWW_HOST = `www.${new URL(SITE_URL).hostname}`;

const handler = {
  async fetch(request, env, ctx) {
    // The CSP allows only the active payment gateway's hosts, and Sentry's when it is set up.
    const withSecurityHeaders = (response) => withHeaders(response, gatewayName(env), env.SENTRY_DSN);
    const url = new URL(request.url);
    if (url.hostname === WWW_HOST) return Response.redirect(`${SITE_URL}${url.pathname}${url.search}`, 301);

    if (url.pathname.startsWith("/api/")) {
      if (!env.DB) {
        console.error("API startup error: D1 binding is not configured.");
        return withSecurityHeaders(
          json({ error: "Starting up, please wait…", code: "STARTING_UP" }, 503)
        );
      }

      try {
        await ensureDb(env);
      } catch (err) {
        console.error("API startup error", err && err.stack ? err.stack : err);
        Sentry.captureException(err);
        return withSecurityHeaders(
          json({ error: "Starting up, please wait…", code: "STARTING_UP" }, 503)
        );
      }

      try {
        return withSecurityHeaders(privateUnlessPublic(await handleApi(request, env, url, ctx)));
      } catch (err) {
        console.error("API error", err && err.stack ? err.stack : err);
        Sentry.captureException(err);
        return withSecurityHeaders(json({ error: "Something went wrong. Please try again." }, 500));
      }
    }

    // One address per page: "/pricing/" moves permanently to "/pricing", so search engines see one URL.
    if (url.pathname.length > 1 && url.pathname.endsWith("/") && isPrerenderedPath(url.pathname.slice(0, -1))) {
      return Response.redirect(`${url.origin}${url.pathname.slice(0, -1)}${url.search}`, 301);
    }
    // CornerQR's own pages, built to static HTML with their own titles and tags (scripts/prerender.mjs).
    if (isPrerenderedPath(url.pathname)) {
      const page = new Request(new URL(`/p${url.pathname}`, url), request);
      return withSecurityHeaders(withCaching(await env.ASSETS.fetch(page), url.pathname));
    }

    // A built file is served as itself. An app page is served the app's index.html (the asset binding
    // falls back to it), so the browser can route it. Any other path is a real 404.
    if (isStaticPath(url.pathname)) {
      return withSecurityHeaders(withCaching(await env.ASSETS.fetch(request), url.pathname));
    }
    if (isAppPath(url.pathname) && bootTarget(url)) {
      // A guest menu: the page and its first data, fetched side by side (worker/boot.js). A fresh GET
      // for the page, so a conditional request can never come back as a 304 with nothing to add to.
      const [page, boot] = await Promise.all([
        env.ASSETS.fetch(new Request(url.toString())),
        withinBudget(loadBoot(env, ctx, url, request.headers.get("cf-connecting-ip") || "")),
      ]);
      if (!boot || !page.ok) {
        return withSecurityHeaders(withRobots(withCaching(page, url.pathname), url.pathname));
      }
      const headers = new Headers(page.headers);
      headers.delete("content-length");
      headers.delete("etag");
      headers.delete("last-modified");
      // It carries today's prices and stock, so it is never stored.
      headers.set("cache-control", "no-store");
      const html = injectBoot(await page.text(), boot);
      return withSecurityHeaders(withRobots(new Response(html, { status: page.status, headers }), url.pathname));
    }
    if (isAppPath(url.pathname)) {
      // The bare domain gets home.html: the homepage already rendered (scripts/prerender.mjs), so search
      // engines and slow phones see it before any script runs. Every other app page keeps the empty
      // index.html, so a café menu never flashes the marketing page while it loads.
      const page = url.pathname === "/" ? new Request(new URL("/home", url), request) : request;
      return withSecurityHeaders(withRobots(withCaching(await env.ASSETS.fetch(page), url.pathname), url.pathname));
    }
    return withSecurityHeaders(notFoundResponse());
  },

  // Hourly: cancel abandoned unpaid tickets, then purge expired sessions, tokens and limits. Daily at 06:00 IST (00:30 UTC): refresh each café's
  // win-back list and its offer codes.
  // Awaited, not handed to waitUntil, so a failing job reaches Sentry before the run ends.
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    await ensureDb(env);
    if (event.cron !== HOURLY_CRON) return winbackCron(env);
    await expireUnpaidOrders(env, new Date(), { ctx });
    await purgeExpiredRows(env);
  },
};

// Sentry for the Worker: errors only, off unless SENTRY_DSN is set. Each report keeps the URL path with
// ids replaced and nothing else of the request (no headers, cookies, body or query), and no console lines,
// which can carry gateway replies (src/lib/scrub.js).
export default Sentry.withSentry(
  (env) => ({
    dsn: env.SENTRY_DSN,
    enabled: Boolean(env.SENTRY_DSN),
    release: env.SENTRY_RELEASE,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    integrations: (defaults) => defaults.filter((integration) => integration.name !== "Console"),
    beforeSend: (event) => scrubEvent(event, { path: true }),
    beforeBreadcrumb: (crumb) => (crumb.category === "console" ? null : scrubBreadcrumb(crumb, scrubPath)),
  }),
  handler
);

// Café pages are thin for search (a menu, a table, an order) and would dilute the site, so they are kept
// out of the index. A café that wants its own landing page (/c/<slug>) found in search is listed in
// site.json "indexableCafes"; its menu, table and order pages stay out either way.
const INDEXABLE_CAFES = new Set(site.indexableCafes || []);
function withRobots(response, pathname) {
  const cafe = /^\/c\/([a-z0-9-]+)(\/.*)?$/.exec(pathname);
  if (!cafe && !/^\/(operator|owner)\/?$/.test(pathname)) return response;
  if (cafe && INDEXABLE_CAFES.has(cafe[1]) && (!cafe[2] || cafe[2] === "/")) return response;
  const tagged = new Response(response.body, response);
  tagged.headers.set("x-robots-tag", "noindex");
  return tagged;
}

// API answers are private and never stored unless a route deliberately made them public (the cached
// guest menu and settings, menu photos with a versioned URL). Anything that sets a cookie is private
// whatever the route said.
export function privateUnlessPublic(response) {
  if (/^public\b/.test(response.headers.get("cache-control") || "") && !response.headers.has("set-cookie")) return response;
  const sealed = new Response(response.body, response);
  sealed.headers.set("cache-control", "private, no-store");
  return sealed;
}

// The operator console and the owner screens: never stored anywhere.
const STAFF_PAGE = /^\/(operator|c\/[a-z0-9-]+\/(owner|admin))\/?$/;

// Vite's bundles never change under the same name (content-hashed), so they are cached for a year. The
// two fonts are not hashed but are treated the same way: a changed font must ship under a new file name.
// Pages are always revalidated, so a deploy shows up on the next visit.
function withCaching(response, pathname) {
  if (!response.ok) return response;
  const cacheControl = /^\/(assets|fonts)\//.test(pathname)
    ? "public, max-age=31536000, immutable"
    : /^\/(img|og)\/|^\/(og\.png|favicon\.(ico|svg)|apple-touch-icon\.png)$/.test(pathname)
      // Not hashed, so not immutable: a week, then refreshed in the background.
      ? "public, max-age=604800, stale-while-revalidate=86400"
      : STAFF_PAGE.test(pathname)
      ? "private, no-store"
      : isAppPath(pathname) || isPrerenderedPath(pathname)
        ? "no-cache"
        : null;
  if (!cacheControl) return response;
  const cached = new Response(response.body, response);
  cached.headers.set("cache-control", cacheControl);
  return cached;
}
