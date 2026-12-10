// Paths outside /api/: app pages and built files are served, anything else is a real 404. Also checks
// the favicon and robots.txt ship with the build's public files.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isAppPath, isStaticPath, notFoundResponse } from "../worker/routes.js";
import worker from "../worker/index.js";

test("every route the app has is an app path, in table and counter cafés alike", () => {
  for (const path of [
    "/",
    "/operator",
    "/owner",
    "/about",
    "/contact",
    "/terms",
    "/privacy",
    "/refund-policy",
    "/refund-policy/",
    "/c/chai-kona",
    "/c/chai-kona/",
    "/c/chai-kona/menu",
    "/c/chai-kona/t/3",
    "/c/chai-kona/t/3/order/MPK7AL",
    "/c/counter-cafe/order/WRCUTG",
    "/c/chai-kona/owner",
    "/c/chai-kona/admin",
    "/c/chai-kona/about",
    "/c/chai-kona/contact",
    "/c/chai-kona/pricing",
    "/c/chai-kona/terms",
    "/c/chai-kona/privacy",
    "/c/chai-kona/refund",
  ]) {
    assert.equal(isAppPath(path), true, path);
  }
});

test("anything else is not an app path", () => {
  for (const path of [
    "/wp-login.php",
    "/admin",
    "/aboutx",
    "/refund",
    "/contact/us",
    "/c",
    "/c/",
    "/c/Chai Kona",
    "/c/chai-kona/menu/extra",
    "/c/chai-kona/t/abc",
    "/c/chai-kona/careers",
    "/c/chai-kona/owner/settings",
    "/.env",
    "/api",
  ]) {
    assert.equal(isAppPath(path), false, path);
  }
});

test("built files are static paths; look-alikes are not", () => {
  for (const path of ["/assets/index-CT3YVtgo.js", "/fonts/inter-latin.woff2", "/favicon.svg", "/favicon.ico", "/apple-touch-icon.png", "/og.png", "/robots.txt", "/sitemap.xml", "/not-found.css", "/intro-gate.js", "/img/phone-menu.webp", "/img/cup/masala.webp"]) {
    assert.equal(isStaticPath(path), true, path);
  }
  for (const path of ["/assets/", "/assets/a/b.js", "/favicon.png", "/robots.txt.bak", "/home.html", "/home", "/img/../worker.js", "/img/a/b/c.webp", "/img/cup/x.svg"]) {
    assert.equal(isStaticPath(path), false, path);
  }
});

test("the Worker answers an unknown path with a 404 page and never asks the asset store", async () => {
  const asked = [];
  const env = { ASSETS: { fetch: async (request) => (asked.push(new URL(request.url).pathname), new Response("APP", { status: 200 })) } };
  const res = await worker.fetch(new Request("https://cafe.example/wp-login.php"), env, {});
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.match(html, /Page not found/);
  assert.match(html, /noindex/);
  assert.doesNotMatch(html, /<script|<style/, "nothing the CSP would block");
  assert.ok(res.headers.get("content-security-policy"), "security headers still apply");
  assert.deepEqual(asked, []);

  assert.equal((await worker.fetch(new Request("https://cafe.example/c/chai-kona/t/3"), env, {})).status, 200);
  assert.equal((await worker.fetch(new Request("https://cafe.example/robots.txt"), env, {})).status, 200);
  assert.deepEqual(asked, ["/c/chai-kona/t/3", "/robots.txt"], "app pages and files go to the asset store");
});

test("robots.txt keeps the operator console and owner pages out of search engines", () => {
  const robots = readFileSync(new URL("../public/robots.txt", import.meta.url), "utf8");
  assert.match(robots, /^User-agent: \*$/m);
  for (const rule of ["Disallow: /operator", "Disallow: /c/*/owner", "Disallow: /c/*/admin"]) {
    assert.ok(robots.split(/\r?\n/).includes(rule), rule);
  }
  assert.doesNotMatch(robots, /^Disallow: \/$/m, "guest pages stay crawlable");
});

test("the favicon is a real file linked from the page", () => {
  const svg = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");
  assert.match(svg, /^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(index, /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml" \/>/);
  assert.equal(notFoundResponse().status, 404);
});

test("the bare domain gets the prerendered homepage, company pages their own; other app pages keep the empty shell", async () => {
  const asked = [];
  const env = { ASSETS: { fetch: async (request) => (asked.push(new URL(request.url).pathname), new Response("PAGE", { status: 200 })) } };
  await worker.fetch(new Request("https://cornerqr.in/"), env, {});
  await worker.fetch(new Request("https://cornerqr.in/c/chai-kona/menu"), env, {});
  await worker.fetch(new Request("https://cornerqr.in/about"), env, {});
  await worker.fetch(new Request("https://cornerqr.in/qr-code-menu"), env, {});
  assert.deepEqual(asked, ["/home", "/c/chai-kona/menu", "/p/about", "/p/qr-code-menu"]);
});

test("hashed bundles and fonts are cached for a year; pages are always revalidated", async () => {
  const env = { ASSETS: { fetch: async () => new Response("x", { status: 200, headers: { "cache-control": "public, max-age=0, must-revalidate" } }) } };
  const cache = async (path) => (await worker.fetch(new Request(`https://cornerqr.in${path}`), env, {})).headers.get("cache-control");
  assert.equal(await cache("/assets/index-CT3YVtgo.js"), "public, max-age=31536000, immutable");
  assert.equal(await cache("/fonts/fraunces-latin.woff2"), "public, max-age=31536000, immutable");
  assert.equal(await cache("/"), "no-cache");
  assert.equal(await cache("/c/chai-kona/t/3"), "no-cache");
  assert.equal(await cache("/robots.txt"), "public, max-age=0, must-revalidate", "other files keep the asset store's default");

  const missing = { ASSETS: { fetch: async () => new Response("gone", { status: 404 }) } };
  const res = await worker.fetch(new Request("https://cornerqr.in/assets/old-123.js"), missing, {});
  assert.equal(res.headers.get("cache-control"), null, "a 404 is never cached for a year");
});

test("a trailing slash on a prerendered page is a 301 to the one URL; robots.txt keeps staff screens out and points to the sitemap", async () => {
  const env = { ASSETS: { fetch: async () => new Response("PAGE", { status: 200 }) } };
  const res = await worker.fetch(new Request("https://cornerqr.in/qr-code-menu/?ref=x"), env, {});
  assert.equal(res.status, 301);
  assert.equal(res.headers.get("location"), "https://cornerqr.in/qr-code-menu?ref=x");
  assert.equal((await worker.fetch(new Request("https://cornerqr.in/about/"), env, {})).status, 301);
  const robots = readFileSync(new URL("../public/robots.txt", import.meta.url), "utf8");
  const lines = robots.split(/\r?\n/);
  for (const path of ["/operator", "/c/*/owner", "/c/*/admin"]) assert.ok(lines.includes(`Disallow: ${path}`), path);
  assert.match(robots, /^Sitemap: https:\/\/cornerqr\.in\/sitemap\.xml$/m);
});

test("café pages and the operator screen carry noindex unless the café opts in", async () => {
  const env = { ASSETS: { fetch: async () => new Response("PAGE", { status: 200 }) } };
  const robots = async (path) => (await worker.fetch(new Request(`https://cornerqr.in${path}`), env, {})).headers.get("x-robots-tag");
  assert.equal(await robots("/c/chai-kona"), "noindex");
  assert.equal(await robots("/c/chai-kona/t/2"), "noindex");
  assert.equal(await robots("/operator"), "noindex");
  assert.equal(await robots("/owner"), "noindex");
  assert.equal(await robots("/"), null);
  assert.equal(await robots("/qr-code-menu"), null);
});
