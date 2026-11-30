// A payment that Razorpay authorized but did not capture must still end up paid, and only ever for
// exactly what the ticket is owed. Runs the real handler on the auth harness (8790) with the gateway
// stubbed (one answer per gateway call, in order) and test-only keys.
import test from "node:test";
import assert from "node:assert/strict";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

const HARNESS = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const KEY_SECRET = "harness-razorpay-secret";
const WEBHOOK_SECRET = "harness-webhook-secret";
const jsonHeaders = { "content-type": "application/json" };

const post = (path, body, headers = {}) =>
  fetch(`${HARNESS}${path}`, { method: "POST", headers: { ...jsonHeaders, ...headers }, body: JSON.stringify(body ?? {}) });
const probe = async (payload) => (await post("/razorpay-probe", payload)).json();

async function sign(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// A placed order whose Razorpay order exists, ready to be paid.
async function payable() {
  const cafe = await (await post("/seed", { serviceMode: "counter" })).json();
  const placed = await fetch(`${HARNESS}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...jsonHeaders, origin: HARNESS, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
  });
  assert.equal(placed.status, 201);
  const { order, trackToken } = await placed.json();
  const created = await probe({
    path: `/api/cafes/${cafe.slug}/orders/${order.id}/payment/razorpay`,
    headers: { "x-order-token": trackToken },
    body: {},
    gateway: { response: { id: `order_${crypto.randomUUID().slice(0, 12)}` } },
  });
  assert.equal(created.status, 200);
  return { cafe, order, razorpayOrderId: created.body.payment.razorpayOrderId };
}

const row = async (ctx) => (await (await post("/order-raw", { cafeId: ctx.cafe.cafeId, orderId: ctx.order.id })).json()).order;
const clean = (ctx) => post("/clean", { cafeId: ctx.cafe.cafeId });

const payment = (ctx, overrides = {}) => ({
  id: "pay_capture_test",
  order_id: ctx.razorpayOrderId,
  amount: ctx.order.totalCents,
  currency: "INR",
  status: "authorized",
  notes: { order_id: ctx.order.id },
  ...overrides,
});

// The guest's browser reporting a payment Razorpay signed; the gateway answers each call in `sequence`.
async function verify(ctx, sequence, paymentId = "pay_capture_test") {
  return probe({
    path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/razorpay/verify`,
    body: {
      razorpay_order_id: ctx.razorpayOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: await sign(KEY_SECRET, `${ctx.razorpayOrderId}|${paymentId}`),
    },
    gateway: { sequence },
  });
}

async function webhook(ctx, event, sequence = []) {
  return probe({
    path: `/api/cafes/${ctx.cafe.slug}/razorpay/webhook`,
    headers: { "x-razorpay-signature": await sign(WEBHOOK_SECRET, JSON.stringify(event)) },
    body: event,
    gateway: { sequence },
  });
}

test("browser check: a captured payment confirms the order", async () => {
  const ctx = await payable();
  try {
    const res = await verify(ctx, [{ body: payment(ctx, { status: "captured" }) }]);
    assert.equal(res.body.paymentStatus, "confirmed");
    assert.equal(res.gateway.length, 1, "no capture call for a payment already captured");
    const stored = await row(ctx);
    assert.equal(stored.payment_status, "confirmed");
    assert.equal(stored.payment_txn, "pay_capture_test");
  } finally {
    await clean(ctx);
  }
});

test("browser check: an authorized payment is captured for exactly the order amount, then confirmed", async () => {
  const ctx = await payable();
  try {
    const res = await verify(ctx, [{ body: payment(ctx) }, { body: payment(ctx, { status: "captured" }) }]);
    assert.equal(res.body.paymentStatus, "confirmed");
    const capture = res.gateway[1];
    assert.match(capture.url, /\/v1\/payments\/pay_capture_test\/capture$/);
    assert.equal(capture.method, "POST");
    assert.deepEqual(JSON.parse(capture.body), { amount: ctx.order.totalCents, currency: "INR" });
    assert.equal(capture.hasAuth, true);
    assert.equal((await row(ctx)).payment_status, "confirmed");
  } finally {
    await clean(ctx);
  }
});

test("browser check: a refused capture is re-read, and confirms only if Razorpay then says captured", async () => {
  const already = await payable();
  const stuck = await payable();
  try {
    const ok = await verify(already, [
      { body: payment(already) },
      { status: 400, body: { error: { description: "This payment has already been captured" } } },
      { body: payment(already, { status: "captured" }) },
    ]);
    assert.equal(ok.body.paymentStatus, "confirmed", "captured elsewhere in the meantime");

    const no = await verify(stuck, [{ body: payment(stuck) }, { status: 400, body: {} }, { body: payment(stuck) }]);
    assert.equal(no.body.paymentStatus, "unpaid");
    assert.equal(no.body.reason, "not-captured");
    assert.equal(no.body.state, "authorized");
    assert.equal((await row(stuck)).payment_status, "unpaid", "never marked paid without Razorpay saying captured");
  } finally {
    await clean(already);
    await clean(stuck);
  }
});

test("an amount mismatch stays unpaid, is never captured, and is logged without secrets", async () => {
  const ctx = await payable();
  try {
    const res = await verify(ctx, [{ body: payment(ctx, { amount: ctx.order.totalCents - 100 }) }]);
    assert.equal(res.body.paymentStatus, "unpaid");
    assert.equal(res.body.reason, "amount-mismatch");
    assert.equal(res.gateway.length, 1, "no capture for the wrong amount");
    assert.equal((await row(ctx)).payment_status, "unpaid");

    const line = res.logs.find((l) => l.includes("Razorpay payment not settled"));
    assert.ok(line, "the refusal is logged");
    for (const part of ["amount-mismatch", ctx.order.id, "pay_capture_test", String(ctx.order.totalCents)]) {
      assert.ok(line.includes(part), `log names ${part}`);
    }
    for (const secret of [KEY_SECRET, WEBHOOK_SECRET, "rzp_test_harness"]) {
      assert.equal(res.logs.some((l) => l.includes(secret)), false, "no key or secret in the logs");
    }
  } finally {
    await clean(ctx);
  }
});

test("webhook payment.authorized captures and confirms", async () => {
  const ctx = await payable();
  try {
    const event = { event: "payment.authorized", payload: { payment: { entity: payment(ctx) } } };
    const res = await webhook(ctx, event, [{ body: payment(ctx, { status: "captured" }) }]);
    assert.equal(res.body.confirmed, true);
    assert.match(res.gateway[0].url, /\/capture$/);
    assert.equal((await row(ctx)).payment_status, "confirmed");
  } finally {
    await clean(ctx);
  }
});

test("webhook first, browser check second: the second changes nothing", async () => {
  const ctx = await payable();
  try {
    const event = { event: "payment.captured", payload: { payment: { entity: payment(ctx, { status: "captured" }) } } };
    assert.equal((await webhook(ctx, event)).body.confirmed, true);
    const paid = await row(ctx);

    const browser = await verify(ctx, [{ body: payment(ctx, { status: "captured" }) }]);
    assert.equal(browser.body.paymentStatus, "confirmed");
    assert.equal(browser.gateway.length, 0, "already paid: Razorpay isn't even asked");
    const after = await row(ctx);
    assert.equal(after.paid_at, paid.paid_at);
    assert.equal(after.payment_txn, paid.payment_txn);
  } finally {
    await clean(ctx);
  }
});

test("browser check first, webhook second: the second changes nothing", async () => {
  const ctx = await payable();
  try {
    assert.equal((await verify(ctx, [{ body: payment(ctx, { status: "captured" }) }])).body.paymentStatus, "confirmed");
    const paid = await row(ctx);
    const event = { event: "payment.captured", payload: { payment: { entity: payment(ctx, { status: "captured" }) } } };
    const late = await webhook(ctx, event);
    assert.equal(late.body.alreadyConfirmed, true);
    assert.equal(late.gateway.length, 0);
    assert.equal((await row(ctx)).paid_at, paid.paid_at);
  } finally {
    await clean(ctx);
  }
});

// The owner's board, signed in for real, so CSRF and the session are exercised.
async function owner(ctx) {
  const login = await post(`/api/cafes/${ctx.cafe.slug}/admin/login`, { password: HARNESS_OWNER_PASSWORD });
  assert.equal(login.status, 200);
  const cookie = (login.headers.getSetCookie?.() || [])[0]?.split(";")[0] || "";
  const session = await (await fetch(`${HARNESS}/api/cafes/${ctx.cafe.slug}/admin/session`, { headers: { cookie } })).json();
  return { cookie, "x-csrf-token": session.csrfToken, origin: HARNESS };
}

const recheck = async (ctx, headers, items) =>
  probe({
    path: `/api/cafes/${ctx.cafe.slug}/admin/orders/${ctx.order.id}/recheck`,
    headers,
    body: {},
    gateway: { sequence: [{ body: { entity: "collection", count: items.length, items } }] },
  });

test("owner re-check settles a stuck order only when Razorpay lists a captured payment", async () => {
  const ctx = await payable();
  try {
    const headers = await owner(ctx);

    const authorizedOnly = await recheck(ctx, headers, [payment(ctx)]);
    assert.equal(authorizedOnly.body.paymentStatus, "unpaid");
    assert.deepEqual(authorizedOnly.body.states, ["authorized"]);
    assert.equal(authorizedOnly.gateway.length, 1, "re-check never captures");
    assert.match(authorizedOnly.gateway[0].url, new RegExp(`/v1/orders/${ctx.razorpayOrderId}/payments$`));

    const wrongAmount = await recheck(ctx, headers, [payment(ctx, { status: "captured", amount: 1 })]);
    assert.equal(wrongAmount.body.paymentStatus, "unpaid");
    assert.equal(wrongAmount.body.reason, "amount-mismatch");

    const captured = await recheck(ctx, headers, [payment(ctx, { status: "failed", id: "pay_old" }), payment(ctx, { status: "captured" })]);
    assert.equal(captured.body.paymentStatus, "confirmed");
    assert.equal((await row(ctx)).payment_txn, "pay_capture_test");
  } finally {
    await clean(ctx);
  }
});

test("owner re-check needs the board's CSRF token", async () => {
  const ctx = await payable();
  try {
    const { cookie } = await owner(ctx);
    const res = await recheck(ctx, { cookie, origin: HARNESS }, [payment(ctx, { status: "captured" })]);
    assert.equal(res.status, 403);
    assert.equal((await row(ctx)).payment_status, "unpaid");
  } finally {
    await clean(ctx);
  }
});
