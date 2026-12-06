// The security audit's fixes (F1–F7), through the real routes on the auth harness (8790) where a route is
// involved, and against the pure helpers otherwise. Cashfree's API is stubbed by the harness probe.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cashfreeOrderBody, CASHFREE_ORDER_TTL_MS } from "../worker/cashfree.js";
import { normalizeCheckoutBody } from "../worker/orders.js";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

const HARNESS = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const jsonHeaders = { "content-type": "application/json" };
const sha = (text) => createHash("sha256").update(text).digest("hex");
const randomIp = () => `198.51.100.${Math.floor(Math.random() * 200) + 20}`;

let alive = false;
try {
  alive = (await fetch(`${HARNESS}/api/health`)).status < 600;
} catch {
  alive = false;
}
const skip = alive ? false : `harness not available at ${HARNESS}`;

const post = (path, body) =>
  fetch(`${HARNESS}${path}`, { method: "POST", headers: jsonHeaders, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
const probe = (payload) => post("/razorpay-probe", { env: { PAYMENT_PROVIDER: "cashfree" }, ...payload });
const clean = (cafe) => post("/clean", { cafeId: cafe.cafeId });
const row = async (cafe, orderId) => (await post("/order-raw", { cafeId: cafe.cafeId, orderId })).order;

function counterOrder(cafe, ip, extra = {}) {
  return fetch(`${HARNESS}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...jsonHeaders, origin: HARNESS, "idempotency-key": crypto.randomUUID(), "cf-connecting-ip": ip },
    body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }], ...extra }),
  });
}

async function ownerHeaders(slug) {
  const res = await fetch(`${HARNESS}/api/cafes/${slug}/admin/login`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ password: HARNESS_OWNER_PASSWORD }),
  });
  assert.equal(res.status, 200);
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const cookie = (list[0] || res.headers.get("set-cookie") || "").split(";")[0];
  const session = await (await fetch(`${HARNESS}/api/cafes/${slug}/admin/session`, { headers: { cookie } })).json();
  return { cookie, origin: HARNESS, "x-csrf-token": session.csrfToken };
}

// F1: the offer on file needs its code; a number alone is not proof.
test("F1: useOffer without the code is refused; a typed code still works", () => {
  const base = { items: [{ itemId: 1, qty: 1 }] };
  assert.equal(normalizeCheckoutBody({ ...base, loyaltyPhone: "9876543210", useOffer: true }, { counter: true }).error, "loyalty");
  const coded = normalizeCheckoutBody({ ...base, loyaltyPhone: "9876543210", offerCode: "CQ-4KX9" }, { counter: true });
  assert.equal(coded.error, undefined);
  assert.equal(coded.loyalty.code, "CQ4KX9");
  assert.equal(normalizeCheckoutBody({ ...base, loyaltyPhone: "9876543210", loyaltyReward: true, offerCode: "CQ4KX9" }, { counter: true }).error, "loyalty");
});

// F3: a Cashfree checkout expires with the ticket, never on Cashfree's long default.
test("F3: the Cashfree order carries an expiry 24 hours ahead, without milliseconds", () => {
  const now = Date.parse("2026-12-06T10:00:00.123Z");
  const body = cashfreeOrderBody({ order: { id: "AB12CD", total_cents: 1999 }, slug: "c", phone: "9876543210", origin: "https://cornerqr.in", now });
  assert.equal(body.order_expiry_time, "2026-12-07T10:00:00Z");
  assert.equal(CASHFREE_ORDER_TTL_MS, 24 * 60 * 60 * 1000);
});

test("F3: cancelling a ticket closes its open Cashfree order, and a late payment is still recorded", { skip }, async () => {
  const cafe = await post("/seed", { serviceMode: "counter" });
  try {
    const placed = await counterOrder(cafe, randomIp());
    assert.equal(placed.status, 201);
    const { order, trackToken } = await placed.json();
    const created = await probe({
      path: `/api/cafes/${cafe.slug}/orders/${order.id}/payment/cashfree`,
      headers: { "x-order-token": trackToken },
      body: { phone: "9876543210" },
      gateway: { response: { order_id: order.id, payment_session_id: "session_harness", order_status: "ACTIVE" } },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.match(JSON.parse(created.gateway[0].body).order_expiry_time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

    const cancelled = await probe({
      method: "PATCH",
      path: `/api/cafes/${cafe.slug}/admin/orders/${order.id}`,
      headers: await ownerHeaders(cafe.slug),
      body: { status: "cancelled" },
      gateway: { response: { order_status: "TERMINATED" } },
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    const closing = cancelled.gateway.find((call) => call.method === "PATCH");
    assert.ok(closing, "the Cashfree order was closed");
    assert.equal(closing.url, `https://sandbox.cashfree.com/pg/orders/${order.id}`);
    assert.deepEqual(JSON.parse(closing.body), { order_status: "TERMINATED" });

    // A payment that cleared anyway is recorded (it has to be refunded), and the ticket stays cancelled.
    const amount = Number((order.totalCents / 100).toFixed(2));
    const late = await probe({
      path: `/api/cafes/${cafe.slug}/orders/${order.id}/payment/cashfree/verify`,
      headers: { "x-order-token": trackToken },
      body: {},
      gateway: {
        response: [{ cf_payment_id: 777, payment_status: "SUCCESS", payment_amount: amount, payment_currency: "INR", payment_group: "upi" }],
      },
    });
    assert.equal(late.body.paymentStatus, "confirmed");
    const r = await row(cafe, order.id);
    assert.equal(r.status, "cancelled");
    assert.equal(r.payment_status, "confirmed");
  } finally {
    await clean(cafe);
  }
});

// F2: pay-at-counter tickets are capped per café and address.
test("F2: the 31st counter order from one address to one café is refused; another café is not", { skip }, async () => {
  const cafe = await post("/seed", { serviceMode: "counter" });
  const other = await post("/seed", { serviceMode: "counter" });
  const ip = randomIp();
  try {
    await post("/rate-limit/seed", { key: `counterorder:${cafe.cafeId}:${sha(ip)}`, count: 30, expires: Date.now() + 60_000 });
    const refused = await counterOrder(cafe, ip);
    assert.equal(refused.status, 429);
    assert.match((await refused.json()).error, /Too many orders/);
    assert.equal((await counterOrder(other, ip)).status, 201, "another café is unaffected");
    assert.equal((await counterOrder(cafe, randomIp())).status, 201, "another address is unaffected");
  } finally {
    await post("/rate-limit/seed", { key: `counterorder:${cafe.cafeId}:${sha(ip)}`, count: 0 });
    await clean(cafe);
    await clean(other);
  }
});

// F7: an attempt is counted before the password is checked, so parallel guesses can't exceed the limit.
test("F7: twelve parallel wrong owner passwords from one address get at most eight answers", { skip }, async () => {
  const cafe = await post("/seed", { serviceMode: "counter" });
  const ip = randomIp();
  try {
    const answers = await Promise.all(
      Array.from({ length: 12 }, () =>
        fetch(`${HARNESS}/api/cafes/${cafe.slug}/admin/login`, {
          method: "POST",
          headers: { ...jsonHeaders, "cf-connecting-ip": ip },
          body: JSON.stringify({ password: "not-the-password-at-all" }),
        }).then((r) => r.status)
      )
    );
    assert.ok(answers.filter((s) => s === 401).length <= 8, `401s: ${answers.join(",")}`);
    assert.ok(answers.every((s) => s === 401 || s === 429), `only 401 or 429: ${answers.join(",")}`);
  } finally {
    await post("/rate-limit/seed", { key: `login:${cafe.cafeId}:${sha(ip)}`, count: 0 });
    await clean(cafe);
  }
});

// F5: operator sign-in, per address (counted first) and across every address.
test("F5: parallel operator guesses are capped per address, and a global cap stops spread-out guessing", { skip }, async () => {
  const ip = randomIp();
  const operatorLogin = (password, from = ip) =>
    fetch(`${HARNESS}/api/operator/login`, {
      method: "POST",
      headers: { ...jsonHeaders, "cf-connecting-ip": from },
      body: JSON.stringify({ password }),
    });
  try {
    const answers = await Promise.all(Array.from({ length: 12 }, () => operatorLogin("wrong-guess").then((r) => r.status)));
    assert.ok(answers.filter((s) => s === 401).length <= 8, `401s: ${answers.join(",")}`);

    await post("/rate-limit/seed", { key: "operatorlogin:all", count: 100, expires: Date.now() + 60_000 });
    const blocked = await operatorLogin("operator-test-password", randomIp());
    assert.equal(blocked.status, 429, "the global cap holds even for a fresh address");
  } finally {
    await post("/rate-limit/seed", { key: "operatorlogin:all", count: 0 });
    await post("/rate-limit/seed", { key: `login:operator:${sha(ip)}`, count: 0 });
  }
});

// Risk 2: the operator console's optional second factor.
test("operator 2FA: with OPERATOR_TOTP_SECRET set, sign-in needs a fresh code, used once", { skip }, async () => {
  const { base32Decode, base32Encode, generateSecret, totp } = await import("../worker/totp.js");
  const secretText = base32Encode(generateSecret());
  const env = { OPERATOR_TOTP_SECRET: secretText };
  const login = (body) =>
    post("/razorpay-probe", { env, method: "POST", path: "/api/operator/login", headers: { "cf-connecting-ip": randomIp() }, body, gateway: { response: {} } });
  try {
    const session = await post("/razorpay-probe", { env, method: "GET", path: "/api/operator/session", headers: {}, gateway: { response: {} } });
    assert.equal(session.status, 401);
    assert.equal(session.body.totpRequired, true);

    assert.equal((await login({ password: "operator-test-password" })).status, 401, "password alone is not enough");
    assert.equal((await login({ password: "operator-test-password", code: "000000" })).status, 401);
    // Use the previous step's code, so the current step is still free for the replay check below.
    const { code } = await totp(base32Decode(secretText), { now: Date.now() - 30_000 });
    assert.equal((await login({ password: "wrong-password-here", code })).status, 401, "a right code can't rescue a wrong password");
    const ok = await login({ password: "operator-test-password", code });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await login({ password: "operator-test-password", code })).status, 401, "the same code can't be used twice");
  } finally {
    await post("/rate-limit/seed", { key: "operatortotp:last", count: 0 });
    await post("/rate-limit/seed", { key: "operatorlogin:all", count: 0 });
  }
});
