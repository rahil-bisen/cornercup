import { ensureDb } from "./db.js";
import { handleApi } from "./api.js";
import { json, withSecurityHeaders } from "./http.js";
import { isAppPath, isStaticPath, notFoundResponse } from "./routes.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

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
    if (isStaticPath(url.pathname) || isAppPath(url.pathname)) {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    }
    return withSecurityHeaders(notFoundResponse());
  },
};
