import { ensureDb } from "./db.js";
import { handleApi } from "./api.js";
import { gatewayName, json, withSecurityHeaders as withHeaders } from "./http.js";
import { isAppPath, isStaticPath, notFoundResponse } from "./routes.js";
import site from "../site.json" with { type: "json" };

// One public address: www.<site> answers with a permanent redirect to the same path on the bare host,
// so guests, cookies and sessions all live on one origin.
const SITE_URL = site.siteUrl.replace(/\/+$/, "");
const WWW_HOST = `www.${new URL(SITE_URL).hostname}`;

export default {
  async fetch(request, env, ctx) {
    // The CSP allows only the active payment gateway's hosts.
    const withSecurityHeaders = (response) => withHeaders(response, gatewayName(env));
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
        return withSecurityHeaders(
          json({ error: "Starting up, please wait…", code: "STARTING_UP" }, 503)
        );
      }

      try {
        return withSecurityHeaders(await handleApi(request, env, url, ctx));
      } catch (err) {
        console.error("API error", err && err.stack ? err.stack : err);
        return withSecurityHeaders(json({ error: "Something went wrong. Please try again." }, 500));
      }
    }

    // A built file is served as itself. An app page is served the app's index.html (the asset binding
    // falls back to it), so the browser can route it. Any other path is a real 404.
    if (isStaticPath(url.pathname)) {
      return withSecurityHeaders(withCaching(await env.ASSETS.fetch(request), url.pathname));
    }
    if (isAppPath(url.pathname)) {
      // The bare domain gets home.html: the homepage already rendered (scripts/prerender.mjs), so search
      // engines and slow phones see it before any script runs. Every other app page keeps the empty
      // index.html, so a café menu never flashes the marketing page while it loads.
      const page = url.pathname === "/" ? new Request(new URL("/home", url), request) : request;
      return withSecurityHeaders(withCaching(await env.ASSETS.fetch(page), url.pathname));
    }
    return withSecurityHeaders(notFoundResponse());
  },
};

// Vite's bundles and the fonts never change under the same name (bundles are content-hashed), so they
// are cached for a year. Pages are always revalidated, so a deploy shows up on the next visit.
function withCaching(response, pathname) {
  if (!response.ok) return response;
  const cacheControl = /^\/(assets|fonts)\//.test(pathname)
    ? "public, max-age=31536000, immutable"
    : isAppPath(pathname)
      ? "no-cache"
      : null;
  if (!cacheControl) return response;
  const cached = new Response(response.body, response);
  cached.headers.set("cache-control", cacheControl);
  return cached;
}
