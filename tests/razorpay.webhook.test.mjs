// When an order may be marked paid online: only after Razorpay's signature (browser) or webhook
// signature checks out, for this exact Razorpay order, amount and currency. Duplicate and late events
// are no-ops, and nothing online ever rewrites cash staff already took. Runs the real handler on the
// auth harness (8790) with the gateway stubbed and test-only keys.
import test from "node:test";
import assert from "node:assert/strict";

const HARNESS = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const KEY_SECRET = "harness-razorpay-secret";
const WEBHOOK_SECRET = "harness-webhook-secret";
const jsonHeaders = { "content-type": "application/json" };

const post = (path, body) =>
  fetch(`${HARNESS}${path}`, { method: "POST", headers: jsonHeaders, body: JSON.stringify(body ?? {}) }).then((r) => r.json());

async function seed() {
  const res = await fetch(`${HARNESS}/seed`, { method: "POST", headers: jsonHeaders, body: JSON.stringify({ serviceMode: "counter" }) });
  assert.equal(res.status, 200);
  return res.json();
}

async function createOrder(cafe) {
  const res = await fetch(`${HARNESS}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...jsonHeaders, origin: HARNESS, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const probe = (payload) => post("/razorpay-probe", payload);

async function sign(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// A placed order with its Razorpay order created, ready to be paid.
async function payable() {
  const cafe = await seed();
  const { order, trackToken } = await createOrder(cafe);
  const created = await probe({
    path: `/api/cafes/${cafe.slug}/orders/${order.id}/payment/razorpay`,
    headers: { "x-order-token": trackToken },
    body: {},
    gateway: { response: { id: `order_${crypto.randomUUID().slice(0, 12)}` } },
  });
  assert.equal(created.status, 200);
  return { cafe, order, razorpayOrderId: created.body.payment.razorpayOrderId };
}

const row = async (cafe, orderId) => (await post("/order-raw", { cafeId: cafe.cafeId, orderId })).order;
const clean = (cafe) => post("/clean", { cafeId: cafe.cafeId });

function paymentEvent(kind, { order, razorpayOrderId }, overrides = {}) {
  return {
    event: kind,
    payload: {
      payment: {
        entity: {
          id: `pay_${crypto.randomUUID().slice(0, 12)}`,
          order_id: razorpayOrderId,
          amount: order.totalCents,
          currency: "INR",
          status: kind === "payment.failed" ? "failed" : "captured",
          notes: { order_id: order.id },
          ...overrides,
        },
      },
    },
  };
}

async function webhook(cafe, event, signature) {
  return probe({
    path: `/api/cafes/${cafe.slug}/razorpay/webhook`,
    headers: { "x-razorpay-signature": signature ?? (await sign(WEBHOOK_SECRET, JSON.stringify(event))) },
    body: event,
  });
}

async function verify(ctx, gatewayPayment) {
  const paymentId = gatewayPayment.id;
  return probe({
    path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/razorpay/verify`,
    body: {
      razorpay_order_id: ctx.razorpayOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: await sign(KEY_SECRET, `${ctx.razorpayOrderId}|${paymentId}`),
    },
    gateway: { response: gatewayPayment },
  });
}

test("a webhook with a bad signature changes nothing", async () => {
  const ctx = await payable();
  try {
    const event = paymentEvent("payment.captured", ctx);
    const res = await webhook(ctx.cafe, event, "0".repeat(64));
    assert.equal(res.status, 400);
    assert.equal((await row(ctx.cafe, ctx.order.id)).payment_status, "unpaid");
  } finally {
    await clean(ctx.cafe);
  }
});

test("a captured webhook settles the order once; a duplicate is a no-op", async () => {
  const ctx = await payable();
  try {
    const event = paymentEvent("payment.captured", ctx);
    const first = await webhook(ctx.cafe, event);
    assert.equal(first.status, 200);
    assert.equal(first.body.confirmed, true);
    const paid = await row(ctx.cafe, ctx.order.id);
    assert.equal(paid.payment_status, "confirmed");
    assert.equal(paid.payment_method, "razorpay");
    assert.equal(paid.payment_ref, ctx.razorpayOrderId);

    const again = await webhook(ctx.cafe, event);
    assert.equal(again.status, 200);
    assert.equal(again.body.alreadyConfirmed, true);
    assert.equal((await row(ctx.cafe, ctx.order.id)).paid_at, paid.paid_at, "settled exactly once");
  } finally {
    await clean(ctx.cafe);
  }
});

test("a webhook arriving late, after the browser already confirmed, changes nothing", async () => {
  const ctx = await payable();
  try {
    const event = paymentEvent("payment.captured", ctx);
    const entity = event.payload.payment.entity;
    const browser = await verify(ctx, { id: entity.id, order_id: ctx.razorpayOrderId, status: "captured", amount: ctx.order.totalCents, currency: "INR" });
    assert.equal(browser.body.paymentStatus, "confirmed");
    const paid = await row(ctx.cafe, ctx.order.id);

    const late = await webhook(ctx.cafe, event);
    assert.equal(late.status, 200);
    assert.equal(late.body.alreadyConfirmed, true);
    assert.equal((await row(ctx.cafe, ctx.order.id)).paid_at, paid.paid_at);

    const lateFailure = await webhook(ctx.cafe, paymentEvent("payment.failed", ctx));
    assert.equal(lateFailure.status, 200);
    assert.equal((await row(ctx.cafe, ctx.order.id)).payment_status, "confirmed", "a late failure never un-pays");
  } finally {
    await clean(ctx.cafe);
  }
});

test("a webhook for a different Razorpay order, amount or currency never settles the order", async () => {
  const ctx = await payable();
  try {
    const cases = [
      [{ order_id: "order_someone_else" }, "order-mismatch"],
      [{ amount: ctx.order.totalCents - 100 }, "amount-mismatch"],
      [{ currency: "USD" }, "currency-mismatch"],
      [{ currency: undefined }, "currency-mismatch"],
      [{ status: "authorized" }, "not-captured"],
    ];
    for (const [overrides, reason] of cases) {
      const res = await webhook(ctx.cafe, paymentEvent("payment.captured", ctx, overrides));
      assert.equal(res.status, 200, "acknowledged so Razorpay stops retrying");
      assert.equal(res.body.ignored, reason, JSON.stringify(overrides));
      assert.equal((await row(ctx.cafe, ctx.order.id)).payment_status, "unpaid", JSON.stringify(overrides));
    }
  } finally {
    await clean(ctx.cafe);
  }
});

test("the browser check needs the payment's order id and currency to match, not merely be absent", async () => {
  const ctx = await payable();
  try {
    const base = { id: "pay_partial", status: "captured", amount: ctx.order.totalCents, currency: "INR", order_id: ctx.razorpayOrderId };

    const noOrder = await verify(ctx, { ...base, order_id: undefined });
    assert.equal(noOrder.status, 409);
    const noCurrency = await verify(ctx, { ...base, currency: undefined });
    assert.equal(noCurrency.body.paymentStatus, "unpaid");
    assert.equal(noCurrency.body.reason, "currency-mismatch");
    assert.equal((await row(ctx.cafe, ctx.order.id)).payment_status, "unpaid");
  } finally {
    await clean(ctx.cafe);
  }
});

test("a failed attempt marks the order failed; the guest can still pay and settle it", async () => {
  const ctx = await payable();
  try {
    assert.equal((await webhook(ctx.cafe, paymentEvent("payment.failed", ctx))).body.failed, true);
    assert.equal((await row(ctx.cafe, ctx.order.id)).payment_status, "failed");

    assert.equal((await webhook(ctx.cafe, paymentEvent("payment.captured", ctx))).body.confirmed, true);
    assert.equal((await row(ctx.cafe, ctx.order.id)).payment_status, "confirmed");
  } finally {
    await clean(ctx.cafe);
  }
});

test("after staff took cash at the counter, a late online payment or failure leaves the cash record alone", async () => {
  const ctx = await payable();
  try {
    await post("/order-state", { cafeId: ctx.cafe.cafeId, orderId: ctx.order.id, paymentStatus: "counter", paymentMethod: "counter" });

    const failed = await webhook(ctx.cafe, paymentEvent("payment.failed", ctx));
    assert.equal(failed.status, 200);
    assert.equal((await row(ctx.cafe, ctx.order.id)).payment_status, "counter", "a late failure doesn't undo the cash");

    const captured = await webhook(ctx.cafe, paymentEvent("payment.captured", ctx));
    assert.equal(captured.status, 200);
    assert.equal(captured.body.ignored, "already-settled");
    const after = await row(ctx.cafe, ctx.order.id);
    assert.equal(after.payment_status, "counter");
    assert.equal(after.payment_method, "counter");
  } finally {
    await clean(ctx.cafe);
  }
});

const config = async (cafe, env) =>
  (await probe({ path: `/api/cafes/${cafe.slug}/config`, method: "GET", env })).body.payments;

test("test keys are reported as test mode; live keys are not", async () => {
  const cafe = await seed();
  try {
    const test = await config(cafe, {});
    assert.equal(test.gateway, true);
    assert.equal(test.testMode, true, "rzp_test_ keys: checkout and board say TEST MODE");

    const live = await config(cafe, { RAZORPAY_KEY_ID: "rzp_live_example" });
    assert.equal(live.gateway, true);
    assert.equal(live.testMode, false);
  } finally {
    await clean(cafe);
  }
});

test("a deployment that takes test keys only keeps Razorpay off for any other key", async () => {
  const cafe = await seed();
  try {
    const refused = await config(cafe, { RAZORPAY_KEY_ID: "rzp_live_example", RAZORPAY_TEST_KEYS_ONLY: "true" });
    assert.equal(refused.gateway, false, "a live key on staging switches payments off");
    assert.equal(refused.keyId, null, "and the key is not published");

    const allowed = await config(cafe, { RAZORPAY_TEST_KEYS_ONLY: "true" });
    assert.equal(allowed.gateway, true);
    assert.equal(allowed.testMode, true);
  } finally {
    await clean(cafe);
  }
});
