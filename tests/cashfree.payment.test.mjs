// Cashfree UPI payments through the real routes on the auth harness (8790), with Cashfree's API stubbed
// and test-only keys. An order is marked paid only when Cashfree's own API reports a SUCCESS payment for
// exactly the amount owed; webhooks must be signed and fresh; duplicates and late failures change nothing;
// and with Cashfree on, the Razorpay routes refuse to run.
import http from "node:http";
import test from "node:test";
import assert from "node:assert/strict";
import { signCashfreeWebhook } from "../worker/cashfree.js";
import { createHash } from "node:crypto";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

const HARNESS = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const SECRET = "harness-cashfree-secret";
const CASHFREE = { PAYMENT_PROVIDER: "cashfree" };
const jsonHeaders = { "content-type": "application/json" };

let alive = false;
try {
  alive = (await fetch(`${HARNESS}/api/health`)).status < 600;
} catch {
  alive = false;
}
const skip = alive ? false : `harness not available at ${HARNESS}`;

const post = (path, body) =>
  fetch(`${HARNESS}${path}`, { method: "POST", headers: jsonHeaders, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
const probe = (payload) => post("/razorpay-probe", { env: CASHFREE, ...payload });

async function placed() {
  const cafe = await post("/seed", { serviceMode: "counter" });
  const res = await fetch(`${HARNESS}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...jsonHeaders, origin: HARNESS, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
  });
  assert.equal(res.status, 201);
  const { order, trackToken } = await res.json();
  return { cafe, order, trackToken };
}

// A placed order whose Cashfree order has been created.
async function payable() {
  const ctx = await placed();
  const created = await probe({
    path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/cashfree`,
    headers: { "x-order-token": ctx.trackToken },
    body: { phone: "9876543210" },
    gateway: { response: { order_id: ctx.order.id, payment_session_id: "session_harness", order_status: "ACTIVE" } },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  return { ...ctx, created };
}

const rupeesOf = (cents) => Number(`${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`);
const payment = (ctx, over = {}) => ({
  cf_payment_id: 5550001,
  payment_status: "SUCCESS",
  payment_amount: rupeesOf(ctx.order.totalCents),
  payment_currency: "INR",
  payment_group: "upi",
  payment_time: "2026-12-02T10:00:00+05:30",
  ...over,
});

const verify = (ctx, payments) =>
  probe({
    path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/cashfree/verify`,
    headers: { "x-order-token": ctx.trackToken },
    body: {},
    gateway: { response: payments },
  });

async function webhook(ctx, type, payments, { secret = SECRET, timestamp = String(Date.now()), tamper, paymentOver = {} } = {}) {
  const event = {
    type,
    event_time: new Date().toISOString(),
    data: { order: { order_id: ctx.order.id, order_amount: rupeesOf(ctx.order.totalCents), order_currency: "INR" }, payment: payment(ctx, paymentOver) },
  };
  const raw = JSON.stringify(event);
  const signature = await signCashfreeWebhook(secret, raw, timestamp);
  return probe({
    path: `/api/cafes/${ctx.cafe.slug}/cashfree/webhook`,
    headers: { "x-webhook-signature": signature, "x-webhook-timestamp": timestamp },
    body: tamper ? tamper(event) : event,
    gateway: { response: payments },
  });
}

const row = async (ctx) => (await post("/order-raw", { cafeId: ctx.cafe.cafeId, orderId: ctx.order.id })).order;
const clean = (ctx) => post("/clean", { cafeId: ctx.cafe.cafeId });

test("creating a payment sends a UPI-only order for the exact amount and returns the session", { skip }, async () => {
  const ctx = await payable();
  try {
    const call = ctx.created.gateway[0];
    assert.equal(call.url, "https://sandbox.cashfree.com/pg/orders");
    assert.equal(call.method, "POST");
    assert.equal(call.hasAuth, true);
    assert.equal(call.apiVersion, "2026-01-01");
    const sent = JSON.parse(call.body);
    assert.equal(sent.order_id, ctx.order.id);
    assert.equal(sent.order_amount, rupeesOf(ctx.order.totalCents));
    assert.equal(sent.order_meta.payment_methods, "upi");
    assert.deepEqual(sent.order_meta.payment_methods_filters, { methods: { action: "ALLOW", values: ["upi"] } });
    assert.equal(sent.customer_details.customer_phone, "9876543210");
    assert.equal(ctx.created.body.payment.paymentSessionId, "session_harness");
    assert.equal(ctx.created.body.payment.mode, "sandbox");
    const r = await row(ctx);
    assert.equal(r.payment_method, "cashfree");
    assert.equal(r.payment_ref, ctx.order.id);
    assert.equal(r.payment_status, "unpaid");
    assert.equal(JSON.stringify(r).includes("9876543210"), false, "the phone number is not stored");
  } finally {
    await clean(ctx);
  }
});

test("a second Pay reuses the Cashfree order instead of creating another", { skip }, async () => {
  const ctx = await payable();
  try {
    const again = await probe({
      path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/cashfree`,
      headers: { "x-order-token": ctx.trackToken },
      body: {},
      gateway: { response: { order_id: ctx.order.id, order_amount: rupeesOf(ctx.order.totalCents), payment_session_id: "session_again", order_status: "ACTIVE" } },
    });
    assert.equal(again.status, 200);
    assert.equal(again.gateway.length, 1);
    assert.equal(again.gateway[0].method, "GET", "only a lookup, no second create");
    assert.equal(again.body.payment.paymentSessionId, "session_again");
  } finally {
    await clean(ctx);
  }
});

test("a payment needs a valid mobile number and the order's tracking token", { skip }, async () => {
  const ctx = await placed();
  try {
    const path = `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/cashfree`;
    const noPhone = await probe({ path, headers: { "x-order-token": ctx.trackToken }, body: { phone: "12345" } });
    assert.equal(noPhone.status, 400);
    assert.equal(noPhone.body.code, "phone");
    assert.equal(noPhone.gateway.length, 0, "Cashfree is not called");
    const noToken = await probe({ path, body: { phone: "9876543210" } });
    assert.equal(noToken.status, 404);
  } finally {
    await clean(ctx);
  }
});

test("pending → success: verify marks paid only on SUCCESS, records UPI, and moves the order to preparing", { skip }, async () => {
  const ctx = await payable();
  try {
    const pending = await verify(ctx, [payment(ctx, { payment_status: "PENDING" })]);
    assert.equal(pending.body.paymentStatus, "unpaid");
    assert.equal(pending.body.state, "PENDING");
    assert.equal(pending.gateway[0].url, `https://sandbox.cashfree.com/pg/orders/${ctx.order.id}/payments`);

    const paid = await verify(ctx, [payment(ctx)]);
    assert.equal(paid.body.paymentStatus, "confirmed");
    const r = await row(ctx);
    assert.equal(r.payment_status, "confirmed");
    assert.equal(r.payment_method, "upi");
    assert.equal(r.payment_txn, "5550001");
    assert.equal(r.status, "preparing", "the seeded item needs preparing");
    assert.equal(r.auto_advanced, 1);
  } finally {
    await clean(ctx);
  }
});

test("pending → failed: verify reports the failure and never marks paid", { skip }, async () => {
  const ctx = await payable();
  try {
    const failed = await verify(ctx, [payment(ctx, { payment_status: "FAILED" })]);
    assert.equal(failed.body.paymentStatus, "unpaid");
    assert.equal(failed.body.state, "FAILED");
    assert.equal(failed.body.paymentId, "5550001");
    assert.equal((await row(ctx)).payment_status, "unpaid");
  } finally {
    await clean(ctx);
  }
});

test("an amount mismatch does not mark paid (verify and webhook)", { skip }, async () => {
  const ctx = await payable();
  try {
    const short = payment(ctx, { payment_amount: rupeesOf(ctx.order.totalCents - 1) });
    const viaVerify = await verify(ctx, [short]);
    assert.notEqual(viaVerify.body.paymentStatus, "confirmed");
    assert.equal(viaVerify.body.reason, "amount-mismatch");
    // The webhook body says the right amount, but the API (the truth) says otherwise.
    const viaHook = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [short]);
    assert.equal(viaHook.status, 200);
    assert.equal(viaHook.body.ignored, "amount-mismatch");
    const over = await verify(ctx, [payment(ctx, { payment_amount: rupeesOf(ctx.order.totalCents + 100) })]);
    assert.equal(over.body.reason, "amount-mismatch", "paying more is refused too");
    assert.equal((await row(ctx)).payment_status, "unpaid");
  } finally {
    await clean(ctx);
  }
});

test("webhook: a valid success is re-confirmed with the API, and a duplicate changes nothing", { skip }, async () => {
  const ctx = await payable();
  try {
    const first = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx)]);
    assert.equal(first.status, 200);
    assert.equal(first.body.confirmed, true);
    assert.equal(first.gateway.length, 1, "the payment is looked up, not taken from the body");
    const after = await row(ctx);
    assert.equal(after.payment_status, "confirmed");

    const again = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx, { cf_payment_id: 999 })]);
    assert.equal(again.status, 200);
    assert.equal(again.body.alreadyConfirmed, true);
    const later = await row(ctx);
    assert.equal(later.payment_txn, after.payment_txn);
    assert.equal(later.paid_at, after.paid_at);
    assert.equal(later.updated_at, after.updated_at);
  } finally {
    await clean(ctx);
  }
});

test("webhook: the API's SUCCESS is required, whatever the event body claims", { skip }, async () => {
  const ctx = await payable();
  try {
    const res = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx, { payment_status: "PENDING" })]);
    assert.equal(res.status, 200);
    assert.equal(res.body.ignored, "not-paid");
    assert.equal((await row(ctx)).payment_status, "unpaid");
  } finally {
    await clean(ctx);
  }
});

test("webhook signatures: wrong secret, tampered body and stale timestamp get 401 and change nothing", { skip }, async () => {
  const ctx = await payable();
  try {
    const wrong = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx)], { secret: "not-the-secret" });
    assert.equal(wrong.status, 401);
    const tampered = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx)], {
      tamper: (e) => ({ ...e, type: "PAYMENT_FAILED_WEBHOOK" }),
    });
    assert.equal(tampered.status, 401);
    const stale = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx)], { timestamp: String(Date.now() - 6 * 60 * 1000) });
    assert.equal(stale.status, 401);
    for (const r of [wrong, tampered, stale]) assert.equal(r.gateway.length, 0, "Cashfree is never asked");
    assert.equal((await row(ctx)).payment_status, "unpaid");
  } finally {
    await clean(ctx);
  }
});

test("webhook: a card-method payment is still checked against amount and status", { skip }, async () => {
  const ctx = await payable();
  try {
    const card = { payment_group: "credit_card", payment_method: { card: {} } };
    const wrongAmount = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx, { ...card, payment_amount: 1 })], { paymentOver: card });
    assert.equal(wrongAmount.body.ignored, "amount-mismatch");
    const notPaid = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx, { ...card, payment_status: "FAILED" })], { paymentOver: card });
    assert.equal(notPaid.body.ignored, "not-paid");
    assert.equal((await row(ctx)).payment_status, "unpaid");

    // The right amount and SUCCESS: the money was taken, so it is paid, recorded as what it was.
    const ok = await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx, card)], { paymentOver: card });
    assert.equal(ok.body.confirmed, true);
    const r = await row(ctx);
    assert.equal(r.payment_status, "confirmed");
    assert.equal(r.payment_method, "cashfree", "not relabelled as UPI");
  } finally {
    await clean(ctx);
  }
});

test("failed and dropped webhooks mark a waiting order failed; a later success still pays; nothing moves backwards", { skip }, async () => {
  const ctx = await payable();
  try {
    const failed = await webhook(ctx, "PAYMENT_FAILED_WEBHOOK", [], { paymentOver: { payment_status: "FAILED" } });
    assert.equal(failed.body.failed, true);
    assert.equal((await row(ctx)).payment_status, "failed");
    const dropped = await webhook(ctx, "PAYMENT_USER_DROPPED_WEBHOOK", [], { paymentOver: { payment_status: "USER_DROPPED" } });
    assert.equal(dropped.status, 200);

    assert.equal((await webhook(ctx, "PAYMENT_SUCCESS_WEBHOOK", [payment(ctx, { cf_payment_id: 5550002 })])).body.confirmed, true);
    const paid = await row(ctx);

    // A late failure from the earlier attempt arrives after the success.
    const late = await webhook(ctx, "PAYMENT_FAILED_WEBHOOK", [], { paymentOver: { payment_status: "FAILED" } });
    assert.equal(late.status, 200);
    const after = await row(ctx);
    assert.equal(after.payment_status, "confirmed");
    assert.equal(after.payment_txn, paid.payment_txn);
  } finally {
    await clean(ctx);
  }
});

test("an all-instant order (chai) goes straight to served when paid", { skip }, async () => {
  const cafe = await post("/seed", { serviceMode: "counter" });
  const login = await fetch(`${HARNESS}/api/cafes/${cafe.slug}/admin/login`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ password: HARNESS_OWNER_PASSWORD }),
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.getSetCookie?.() || [])[0]?.split(";")[0] || "";
  const session = await (await fetch(`${HARNESS}/api/cafes/${cafe.slug}/admin/session`, { headers: { cookie } })).json();
  const saved = await fetch(`${HARNESS}/api/cafes/${cafe.slug}/admin/menu/${cafe.itemId}`, {
    method: "PATCH",
    headers: { ...jsonHeaders, cookie, origin: HARNESS, "x-csrf-token": session.csrfToken },
    body: JSON.stringify({ serveInstantly: true }),
  });
  assert.equal(saved.status, 200);
  const res = await fetch(`${HARNESS}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...jsonHeaders, origin: HARNESS, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
  });
  const { order, trackToken } = await res.json();
  const ctx = { cafe, order, trackToken };
  try {
    const created = await probe({
      path: `/api/cafes/${cafe.slug}/orders/${order.id}/payment/cashfree`,
      headers: { "x-order-token": trackToken },
      body: { phone: "9876543210" },
      gateway: { response: { payment_session_id: "s", order_status: "ACTIVE" } },
    });
    assert.equal(created.status, 200);
    assert.equal((await verify(ctx, [payment(ctx)])).body.paymentStatus, "confirmed");
    assert.equal((await row(ctx)).status, "served");
  } finally {
    await clean(ctx);
  }
});

test("with Cashfree on, the Razorpay routes and webhook refuse to run", { skip }, async () => {
  const ctx = await placed();
  try {
    const create = await probe({
      path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/razorpay`,
      headers: { "x-order-token": ctx.trackToken },
      body: {},
    });
    assert.equal(create.status, 503);
    const hook = await probe({ path: `/api/cafes/${ctx.cafe.slug}/razorpay/webhook`, body: { event: "payment.captured" } });
    assert.equal(hook.status, 503);
    for (const r of [create, hook]) assert.equal(r.gateway.length, 0);
    // And the other way round: on a Razorpay rollback the Cashfree webhook refuses.
    const cf = await post("/razorpay-probe", { env: { PAYMENT_PROVIDER: "razorpay" }, path: `/api/cafes/${ctx.cafe.slug}/cashfree/webhook`, body: {} });
    assert.equal(cf.status, 503);
  } finally {
    await clean(ctx);
  }
});

/* ------------------------------------------- never pay twice (return from the UPI app) */

const createAgain = (ctx, gateway, extra = {}) =>
  probe({
    path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/cashfree`,
    headers: { "x-order-token": ctx.trackToken },
    body: { phone: "9876543210" },
    gateway,
    ...extra,
  });
const cashfreeOrder = (ctx, over = {}) => ({
  order_id: ctx.order.id,
  order_amount: rupeesOf(ctx.order.totalCents),
  payment_session_id: "session_reused",
  order_status: "ACTIVE",
  ...over,
});

test("Pay on an order already paid answers 409 {status: paid} and never calls Cashfree", { skip }, async () => {
  const ctx = await payable();
  try {
    const settled = await verify(ctx, [payment(ctx)]);
    assert.equal(settled.body.paymentStatus, "confirmed");
    const again = await createAgain(ctx, { response: cashfreeOrder(ctx) });
    assert.equal(again.status, 409);
    assert.equal(again.body.status, "paid");
    assert.equal(again.body.code, "paid");
    assert.equal(again.gateway.length, 0, "no Cashfree call at all");
  } finally {
    await clean(ctx);
  }
});

test("Pay after the guest already paid in the UPI app (webhook not here yet): settles, no second checkout", { skip }, async () => {
  const ctx = await payable();
  try {
    assert.equal((await row(ctx)).payment_status, "unpaid");
    const again = await createAgain(ctx, {
      sequence: [{ body: cashfreeOrder(ctx, { order_status: "PAID" }) }, { body: [payment(ctx)] }],
    });
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.equal(again.body.status, "paid");
    assert.equal(again.body.paymentSessionId, undefined, "no checkout session is handed out");
    assert.equal(again.gateway.some((c) => c.method === "POST"), false, "no Cashfree order is created");
    assert.equal((await row(ctx)).payment_status, "confirmed", "our order is marked paid from Cashfree's answer");
  } finally {
    await clean(ctx);
  }
});

test("a dropped or failed UPI payment can be retried on the same Cashfree order", { skip }, async () => {
  const ctx = await payable();
  try {
    for (const state of ["USER_DROPPED", "FAILED"]) {
      const checked = await verify(ctx, [payment(ctx, { payment_status: state })]);
      assert.equal(checked.body.paymentStatus, "unpaid");
      assert.equal(checked.body.state, state);
      const retry = await createAgain(ctx, { response: cashfreeOrder(ctx) });
      assert.equal(retry.status, 200);
      assert.equal(retry.body.payment.paymentSessionId, "session_reused");
      assert.deepEqual(retry.gateway.map((c) => c.method), ["GET"], "a lookup of the same order, never a second create");
      assert.equal(retry.gateway[0].url, `https://sandbox.cashfree.com/pg/orders/${ctx.order.id}`);
    }
  } finally {
    await clean(ctx);
  }
});

test("two Pay taps at the same moment create one Cashfree order", { skip }, async () => {
  const held = new Map();
  const server = http.createServer((req, res) => {
    held.set(new URL(req.url, "http://127.0.0.1").searchParams.get("name"), () => res.end("released"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/hold`;
  const gate = `cf-race-${crypto.randomUUID()}`;
  const ctx = await placed();
  try {
    const first = createAgain(ctx, { response: cashfreeOrder(ctx, { payment_session_id: "session_first" }) }, { gateUrl: `${base}?name=${gate}`, gateName: gate });
    for (let i = 0; i < 100 && !held.has(gate); i += 1) await new Promise((r) => setTimeout(r, 50));
    assert.ok(held.has(gate), "the first tap reached Cashfree");

    const second = await createAgain(ctx, { response: cashfreeOrder(ctx) });
    assert.equal(second.status, 409);
    assert.match(second.body.error, /already being prepared/i);
    assert.equal(second.gateway.length, 0, "the second tap never reaches Cashfree");

    held.get(gate)();
    const won = await first;
    assert.equal(won.status, 200);
    assert.deepEqual(won.gateway.map((c) => c.method), ["POST"], "exactly one Cashfree order");
    assert.equal(JSON.parse(won.gateway[0].body).order_id, ctx.order.id, "its id is our order id, so Cashfree itself refuses a duplicate");
  } finally {
    for (const release of held.values()) release();
    await clean(ctx);
    await new Promise((resolve) => server.close(resolve));
  }
});

// --- Load-test fixes: verify polling off the durable limit; the counter and UPI never both take money --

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

const counterTap = async (ctx, payments) =>
  probe({
    method: "PATCH",
    path: `/api/cafes/${ctx.cafe.slug}/admin/orders/${ctx.order.id}`,
    headers: await ownerHeaders(ctx.cafe.slug),
    body: { paymentStatus: "counter" },
    gateway: { response: payments },
  });

test("UPI verify polling from one café Wi-Fi isn't refused by the durable per-IP write limit", { skip }, async () => {
  const ip = `203.0.113.${Math.floor(Math.random() * 200) + 20}`;
  const key = `api:${createHash("sha256").update(ip).digest("hex")}`;
  const contexts = [await payable(), await payable(), await payable()];
  try {
    // The room's write budget is already spent: a new order from this address would be refused.
    await post("/rate-limit/seed", { key, count: 600, expires: Date.now() + 60_000 });
    for (const ctx of contexts) {
      for (let i = 0; i < 5; i += 1) {
        const polled = await probe({
          path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/cashfree/verify`,
          headers: { "x-order-token": ctx.trackToken, "x-forwarded-for": ip },
          body: {},
          gateway: { response: [] },
        });
        assert.equal(polled.status, 200, "verify is not 429'd");
      }
    }
    assert.equal((await post("/rate-limit/row", { key })).row.count, 600, "and it wrote nothing to the durable counter");
  } finally {
    for (const ctx of contexts) await clean(ctx);
  }
});

test("a counter tap after the UPI payment cleared answers 409 and the order stays paid online", { skip }, async () => {
  const ctx = await payable();
  try {
    const tapped = await counterTap(ctx, [payment(ctx)]);
    assert.equal(tapped.status, 409, JSON.stringify(tapped.body));
    assert.equal(tapped.body.code, "payment_already_confirmed");
    assert.match(tapped.body.error, /already paid online/);
    const r = await row(ctx);
    assert.equal(r.payment_status, "confirmed");
    assert.equal(r.payment_method, "upi");
  } finally {
    await clean(ctx);
  }
});

test("verify after staff took cash at the counter tells the guest not to pay again", { skip }, async () => {
  const ctx = await payable();
  try {
    const tapped = await counterTap(ctx, []);
    assert.equal(tapped.status, 200, JSON.stringify(tapped.body));
    assert.equal((await row(ctx)).payment_method, "counter");
    const polled = await verify(ctx, [payment(ctx)]);
    assert.equal(polled.status, 200);
    assert.equal(polled.body.reason, "paid-at-counter");
    assert.equal(polled.body.paymentStatus, "counter");
    assert.equal(polled.gateway.length, 1, "Cashfree was asked, not short-circuited");
    assert.equal((await row(ctx)).payment_status, "counter", "the counter record is never rewritten");
  } finally {
    await clean(ctx);
  }
});
