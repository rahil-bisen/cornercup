// Error reports (Sentry) never carry guest details: src/lib/scrub.js is the beforeSend of both the
// browser and the Worker, and worker/http.js lets the browser reach only Sentry's ingest host.
import test from "node:test";
import assert from "node:assert/strict";
import { scrubEvent, scrubPath, scrubUrl } from "../src/lib/scrub.js";
import { sentryIngest, withSecurityHeaders } from "../worker/http.js";

const event = () => ({
  request: {
    url: "https://cornerqr.in/c/chai-kona/order/K7Q2XM?table=3#t=secret-track-token",
    method: "GET",
    headers: { cookie: "cc_session=abc", "x-order-token": "tok", "idempotency-key": "key" },
    cookies: { cc_session: "abc" },
    data: '{"phone":"9876543210"}',
    query_string: "table=3",
  },
  user: { ip_address: "1.2.3.4" },
  transaction: "GET /api/cafes/chai-kona/orders/K7Q2XM/payment/cashfree/verify",
  extra: { phone: "9876543210", order: { mobile: "98", total: 290, trackToken: "t" }, code: "123456", status_code: 500 },
  contexts: { cloudflare: { city: "Pune", latitude: "18.5", postalCode: "411001", colo: "BOM" }, os: { name: "Android" } },
  breadcrumbs: [
    { category: "fetch", type: "http", data: { method: "POST", url: "/api/cafes/chai-kona/orders?x=1", status_code: 201, request_body: '{"phone":"98"}' } },
    { category: "navigation", data: { from: "/c/chai-kona/order/K7Q2XM#t=abc", to: "/c/chai-kona/menu?table=2" } },
    { category: "ui.click", message: "button.btn", data: { location: { lat: 1 }, label: "Pay" } },
  ],
});

test("the browser's report keeps the page path and loses the query, hash, headers, cookies, body and user", () => {
  const out = scrubEvent(event());
  assert.deepEqual(out.request, { url: "https://cornerqr.in/c/chai-kona/order/K7Q2XM", method: "GET" });
  assert.equal(out.user, undefined);
  assert.deepEqual(out.extra, { order: { total: 290 }, status_code: 500 }, "phone, mobile, tokens and the code are gone");
  assert.deepEqual(out.contexts, { cloudflare: { colo: "BOM" }, os: { name: "Android" } }, "no city, postal code or coordinates");
  assert.deepEqual(out.breadcrumbs[0].data, { method: "POST", url: "/api/cafes/chai-kona/orders", status_code: 201 }, "a request keeps where it went, never its body");
  assert.deepEqual(out.breadcrumbs[1].data, { from: "/c/chai-kona/order/K7Q2XM", to: "/c/chai-kona/menu" });
  assert.deepEqual(out.breadcrumbs[2].data, { label: "Pay" });
  assert.ok(!JSON.stringify(out).includes("secret-track-token") && !JSON.stringify(out).includes("9876543210"));
});

test("the Worker's report keeps only the path, with order ids and tokens replaced", () => {
  const out = scrubEvent(event(), { path: true });
  assert.deepEqual(out.request, { url: "/c/chai-kona/order/:id", method: "GET" });
  assert.equal(out.transaction, "GET /api/cafes/chai-kona/orders/:id/payment/cashfree/verify");
  assert.equal(scrubPath("https://api.telegram.org/bot123:ABCdef/sendMessage"), "/:id/:id", "a bot token in a path never survives");
  assert.equal(scrubPath("/api/cafes/chai-kona/admin/menu/42/image"), "/api/cafes/chai-kona/admin/menu/:id/image");
  assert.equal(scrubUrl("/c/x/order/AB?t=1#t=2"), "/c/x/order/AB");
});

test("the CSP lets the browser reach only the DSN's Sentry ingest host, and nothing without a DSN", () => {
  assert.equal(sentryIngest("https://k@o4507.ingest.de.sentry.io/123"), "https://o4507.ingest.de.sentry.io");
  assert.equal(sentryIngest("https://k@sentry.io.evil.com/1"), "");
  assert.equal(sentryIngest(undefined), "");
  const csp = (dsn) => withSecurityHeaders(new Response("x"), "cashfree", dsn).headers.get("content-security-policy");
  const connect = (dsn) => csp(dsn).split("; ").find((d) => d.startsWith("connect-src"));
  assert.ok(connect("https://k@o1.ingest.de.sentry.io/2").endsWith(" https://o1.ingest.de.sentry.io"));
  assert.ok(!connect(undefined).includes("sentry"));
  assert.equal(csp("https://k@o1.ingest.de.sentry.io/2").replace(" https://o1.ingest.de.sentry.io", ""), csp(undefined), "nothing else changes");
});
