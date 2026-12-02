// https://cornerqr.in is the one public address. The production config cannot switch the old
// workers.dev address back on, www redirects to the bare host, and sign-in cookies, sessions and CSRF
// work on cornerqr.in for the operator and an owner. The real Worker runs against real SQLite.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker/index.js";
import { resetEnsureDbForTests } from "../worker/db.js";

const site = JSON.parse(readFileSync(new URL("../site.json", import.meta.url), "utf8"));
const ORIGIN = "https://cornerqr.in";
const OLD_ORIGIN = "https://corner-cup.rahilbisen8.workers.dev";

// wrangler.jsonc has only whole-line // comments and no trailing commas.
const config = JSON.parse(
  readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line))
    .join("\n")
);

test("site.json names cornerqr.in as the public address", () => {
  assert.equal(site.siteUrl, ORIGIN);
});

test("production serves only the custom domains: workers.dev and preview URLs stay off", () => {
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  const host = new URL(site.siteUrl).hostname;
  assert.deepEqual(config.routes, [
    { pattern: host, custom_domain: true },
    { pattern: `www.${host}`, custom_domain: true },
  ]);
  const staging = readFileSync(new URL("../wrangler.staging.jsonc", import.meta.url), "utf8");
  assert.doesNotMatch(staging, /cornerqr\.in/, "staging keeps its own workers.dev address");
});

test("www.cornerqr.in redirects permanently to the same path on cornerqr.in", async () => {
  for (const path of ["/c/chai-kona/t/3?x=1", "/api/health", "/"]) {
    const res = await worker.fetch(new Request(`https://www.cornerqr.in${path}`), {}, {});
    assert.equal(res.status, 301, path);
    assert.equal(res.headers.get("location"), `${ORIGIN}${path}`, path);
  }
});

// D1-shaped binding over node:sqlite.
function fakeD1(db) {
  const statement = (sql, args = []) => ({
    sql,
    bind: (...values) => statement(sql, values),
    exec() {
      const prepared = db.prepare(sql);
      if (/^\s*(SELECT|PRAGMA|WITH)/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
        const results = prepared.all(...args);
        return { results, meta: { changes: results.length } };
      }
      return { results: [], meta: { changes: Number(prepared.run(...args).changes) } };
    },
    async run() {
      return this.exec();
    },
    async all() {
      return this.exec();
    },
    async first() {
      return (this.exec().results || [])[0] || null;
    },
    async raw() {
      return (this.exec().results || []).map((row) => Object.values(row));
    },
  });
  return {
    prepare: (sql) => statement(sql),
    async batch(list) {
      db.exec("BEGIN");
      try {
        const out = list.map((s) => s.exec());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

const OPERATOR_PASSWORD = "operator-on-cornerqr-test";
const OWNER_PASSWORD = "owner-on-cornerqr-test";

function deployment() {
  resetEnsureDbForTests();
  const env = {
    DB: fakeD1(new DatabaseSync(":memory:")),
    ADMIN_SECRET: "a".repeat(48),
    OPERATOR_PASSWORD,
    ORDER_TRACK_SECRET: "t".repeat(48),
  };
  const call = (path, { method = "GET", body, cookie, csrf, origin = ORIGIN, ip = "203.0.113.7" } = {}) =>
    worker.fetch(
      new Request(`${ORIGIN}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": ip,
          ...(origin ? { origin } : {}),
          ...(cookie ? { cookie } : {}),
          ...(csrf ? { "x-csrf-token": csrf } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env,
      { waitUntil() {} }
    );
  return { env, call };
}

const cookieOf = (res) => String(res.headers.get("set-cookie") || "");

function assertHostOnlySecureCookie(setCookie, label) {
  assert.match(setCookie, /HttpOnly/, `${label}: HttpOnly`);
  assert.match(setCookie, /Secure/, `${label}: Secure on https://cornerqr.in`);
  assert.match(setCookie, /SameSite=Strict/, `${label}: SameSite=Strict`);
  assert.doesNotMatch(setCookie, /Domain=/i, `${label}: host-only, so it belongs to cornerqr.in alone`);
}

test("operator and owner sign-in, sessions and CSRF work on cornerqr.in, and the old origin is refused", async () => {
  const { call } = deployment();

  // Operator: sign in, then a CSRF-protected write.
  const login = await call("/api/operator/login", { method: "POST", body: { password: OPERATOR_PASSWORD } });
  assert.equal(login.status, 200, "operator sign-in");
  assertHostOnlySecureCookie(cookieOf(login), "operator cookie");
  const operatorCookie = cookieOf(login).split(";")[0];
  const { csrfToken } = await login.json();

  const session = await call("/api/operator/session", { cookie: operatorCookie });
  assert.equal(session.status, 200, "the operator session holds on cornerqr.in");

  const fromOld = await call("/api/operator/cafes", {
    method: "POST",
    cookie: operatorCookie,
    csrf: csrfToken,
    origin: OLD_ORIGIN,
    body: { name: "Old Origin", password: OWNER_PASSWORD, serviceMode: "counter" },
  });
  assert.equal(fromOld.status, 403, "a write from the old workers.dev origin is refused");

  const created = await call("/api/operator/cafes", {
    method: "POST",
    cookie: operatorCookie,
    csrf: csrfToken,
    body: { name: "Domain Cafe", slug: "domain-cafe", password: OWNER_PASSWORD, serviceMode: "counter" },
  });
  assert.equal(created.status, 201, "a CSRF-protected operator write works on cornerqr.in");

  // Owner: sign in, read the session's CSRF token, then a protected write.
  const ownerLogin = await call("/api/cafes/domain-cafe/admin/login", { method: "POST", body: { password: OWNER_PASSWORD } });
  assert.equal(ownerLogin.status, 200, "owner sign-in");
  assertHostOnlySecureCookie(cookieOf(ownerLogin), "owner cookie");
  const ownerCookie = cookieOf(ownerLogin).split(";")[0];
  const ownerSession = await call("/api/cafes/domain-cafe/admin/session", { cookie: ownerCookie });
  assert.equal(ownerSession.status, 200);
  const ownerCsrf = (await ownerSession.json()).csrfToken;
  assert.ok(ownerCsrf, "the board gets a CSRF token");

  const item = { name: "Filter Coffee", category: "Coffee", priceCents: 6000 };
  const ownerFromOld = await call("/api/cafes/domain-cafe/admin/menu", {
    method: "POST",
    cookie: ownerCookie,
    csrf: ownerCsrf,
    origin: OLD_ORIGIN,
    body: item,
  });
  assert.equal(ownerFromOld.status, 403, "an owner write from the old origin is refused");
  const added = await call("/api/cafes/domain-cafe/admin/menu", { method: "POST", cookie: ownerCookie, csrf: ownerCsrf, body: item });
  assert.ok(added.status === 200 || added.status === 201, `an owner write works on cornerqr.in (got ${added.status})`);
});
