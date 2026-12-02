// When Razorpay confirms an online payment, a still-'new' order moves on in the same database update:
// to 'served' if every line is "serve instantly", otherwise to 'preparing'. Counter and unpaid orders,
// orders staff already moved, and cancelled orders are left alone, and a second confirmation changes
// nothing. Real routes on the auth harness (8790), gateway stubbed, test-only keys.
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

// A café with its seeded item, signed in as its owner (cookie + CSRF), so the menu editor API is real.
async function cafeWithOwner() {
  const cafe = await (await post("/seed", { serviceMode: "counter" })).json();
  const login = await post(`/api/cafes/${cafe.slug}/admin/login`, { password: HARNESS_OWNER_PASSWORD });
  assert.equal(login.status, 200);
  const cookie = (login.headers.getSetCookie?.() || [])[0]?.split(";")[0] || "";
  const session = await (await fetch(`${HARNESS}/api/cafes/${cafe.slug}/admin/session`, { headers: { cookie } })).json();
  const owner = { ...jsonHeaders, cookie, origin: HARNESS, "x-csrf-token": session.csrfToken };
  const api = (path, method, body) =>
    fetch(`${HARNESS}/api/cafes/${cafe.slug}/admin/${path}`, { method, headers: owner, body: body ? JSON.stringify(body) : undefined });
  return { cafe, api };
}

async function setInstant(ctx, itemId, serveInstantly) {
  const res = await ctx.api(`menu/${itemId}`, "PATCH", { serveInstantly });
  assert.equal(res.status, 200, "the menu editor saves Serve instantly");
}

async function addItem(ctx, name, serveInstantly) {
  const res = await ctx.api("menu", "POST", { name, category: "Test", priceCents: 5000, serveInstantly });
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

// A placed order (counter checkout, as the other payment tests do) with its Razorpay order created.
async function placeOnline(ctx, itemIds) {
  const placed = await fetch(`${HARNESS}/api/cafes/${ctx.cafe.slug}/orders`, {
    method: "POST",
    headers: { ...jsonHeaders, origin: HARNESS, "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify({ paymentMethod: "counter", items: itemIds.map((itemId) => ({ itemId, qty: 1 })) }),
  });
  assert.equal(placed.status, 201);
  const { order, trackToken } = await placed.json();
  const created = await probe({
    path: `/api/cafes/${ctx.cafe.slug}/orders/${order.id}/payment/razorpay`,
    headers: { "x-order-token": trackToken },
    body: {},
    gateway: { response: { id: `order_${crypto.randomUUID().slice(0, 12)}` } },
  });
  assert.equal(created.status, 200);
  return { order, razorpayOrderId: created.body.payment.razorpayOrderId };
}

const captured = (o) => ({
  id: `pay_${o.order.id}`,
  order_id: o.razorpayOrderId,
  amount: o.order.totalCents,
  currency: "INR",
  status: "captured",
  notes: { order_id: o.order.id },
});

async function payByBrowser(ctx, o) {
  const paymentId = `pay_${o.order.id}`;
  return probe({
    path: `/api/cafes/${ctx.cafe.slug}/orders/${o.order.id}/payment/razorpay/verify`,
    body: {
      razorpay_order_id: o.razorpayOrderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: await sign(KEY_SECRET, `${o.razorpayOrderId}|${paymentId}`),
    },
    gateway: { sequence: [{ body: captured(o) }] },
  });
}

async function payByWebhook(ctx, o) {
  const event = { event: "payment.captured", payload: { payment: { entity: captured(o) } } };
  return probe({
    path: `/api/cafes/${ctx.cafe.slug}/razorpay/webhook`,
    headers: { "x-razorpay-signature": await sign(WEBHOOK_SECRET, JSON.stringify(event)) },
    body: event,
  });
}

const row = async (ctx, o) =>
  (await (await post("/order-raw", { cafeId: ctx.cafe.cafeId, orderId: o.order.id })).json()).order;
const staffSet = (ctx, o, body) => ctx.api(`orders/${o.order.id}`, "PATCH", body);
const clean = (ctx) => post("/clean", { cafeId: ctx.cafe.cafeId });

test("a paid online order moves from new to preparing, keeping its number, and is marked Auto", async () => {
  const ctx = await cafeWithOwner();
  try {
    const o = await placeOnline(ctx, [ctx.cafe.itemId]);
    const before = await row(ctx, o);
    assert.equal((await payByBrowser(ctx, o)).body.paymentStatus, "confirmed");
    const after = await row(ctx, o);
    assert.equal(after.status, "preparing");
    assert.equal(after.auto_advanced, 1);
    assert.equal(after.payment_status, "confirmed");
    assert.equal(after.queue_no, before.queue_no, "the daily order number never changes");
    assert.equal(after.business_date, before.business_date);
    assert.ok(after.updated_at > before.updated_at, "updated_at moves, as with a manual change");

    const board = await (await ctx.api("orders", "GET")).json();
    assert.equal(board.orders.find((x) => x.id === o.order.id).autoAdvanced, true, "the board sees Auto");
  } finally {
    await clean(ctx);
  }
});

test("an order whose every item is Serve instantly goes straight to served", async () => {
  const ctx = await cafeWithOwner();
  try {
    await setInstant(ctx, ctx.cafe.itemId, true);
    const bottle = await addItem(ctx, "Bottled Water", true);
    const o = await placeOnline(ctx, [ctx.cafe.itemId, bottle]);
    await payByWebhook(ctx, o);
    const after = await row(ctx, o);
    assert.equal(after.status, "served");
    assert.equal(after.auto_advanced, 1);

    const guest = await (await ctx.api("orders", "GET")).json();
    assert.equal(guest.orders.find((x) => x.id === o.order.id).status, "served");
  } finally {
    await clean(ctx);
  }
});

test("a mixed order (one item needs the kitchen) goes to preparing", async () => {
  const ctx = await cafeWithOwner();
  try {
    const bottle = await addItem(ctx, "Bottled Water", true);
    const o = await placeOnline(ctx, [ctx.cafe.itemId, bottle]); // the seeded item is not instant
    await payByBrowser(ctx, o);
    assert.equal((await row(ctx, o)).status, "preparing");
  } finally {
    await clean(ctx);
  }
});

test("the flag is copied when the order is placed: a later menu edit doesn't change it", async () => {
  const ctx = await cafeWithOwner();
  try {
    await setInstant(ctx, ctx.cafe.itemId, true);
    const o = await placeOnline(ctx, [ctx.cafe.itemId]);
    await setInstant(ctx, ctx.cafe.itemId, false); // changed after the order was placed
    await payByBrowser(ctx, o);
    assert.equal((await row(ctx, o)).status, "served", "the order keeps the flag it was placed with");
  } finally {
    await clean(ctx);
  }
});

test("a counter-paid order and an unpaid order keep the normal flow", async () => {
  const ctx = await cafeWithOwner();
  try {
    await setInstant(ctx, ctx.cafe.itemId, true);
    const counterPaid = await placeOnline(ctx, [ctx.cafe.itemId]);
    assert.equal((await staffSet(ctx, counterPaid, { paymentStatus: "counter" })).status, 200);
    const cash = await row(ctx, counterPaid);
    assert.equal(cash.status, "new", "money taken at the counter doesn't move the ticket");
    assert.equal(cash.auto_advanced, 0);

    const unpaid = await placeOnline(ctx, [ctx.cafe.itemId]);
    assert.equal((await row(ctx, unpaid)).status, "new", "an unpaid order is never started");
  } finally {
    await clean(ctx);
  }
});

test("paying twice, or webhook plus browser check, applies the move only once", async () => {
  const ctx = await cafeWithOwner();
  try {
    const o = await placeOnline(ctx, [ctx.cafe.itemId]);
    await payByWebhook(ctx, o);
    const first = await row(ctx, o);
    assert.equal(first.status, "preparing");

    // Staff carry on; then the browser check and a duplicate webhook arrive late.
    assert.equal((await staffSet(ctx, o, { status: "ready" })).status, 200);
    assert.equal((await payByBrowser(ctx, o)).body.paymentStatus, "confirmed");
    await payByWebhook(ctx, o);
    const after = await row(ctx, o);
    assert.equal(after.status, "ready", "a late confirmation never pulls staff's ticket back");
    assert.equal(after.paid_at, first.paid_at, "and the payment was recorded once");
  } finally {
    await clean(ctx);
  }
});

test("an order staff already moved, or cancelled, is left alone when the payment lands", async () => {
  const ctx = await cafeWithOwner();
  try {
    await setInstant(ctx, ctx.cafe.itemId, true);

    const moved = await placeOnline(ctx, [ctx.cafe.itemId]);
    assert.equal((await staffSet(ctx, moved, { status: "preparing" })).status, 200);
    await payByBrowser(ctx, moved);
    const m = await row(ctx, moved);
    assert.equal(m.status, "preparing", "not jumped to served behind staff's back");
    assert.equal(m.auto_advanced, 0, "and not marked Auto");
    assert.equal(m.payment_status, "confirmed", "the payment itself is still recorded");

    const cancelled = await placeOnline(ctx, [ctx.cafe.itemId]);
    assert.equal((await staffSet(ctx, cancelled, { status: "cancelled" })).status, 200);
    await payByWebhook(ctx, cancelled);
    const c = await row(ctx, cancelled);
    assert.equal(c.status, "cancelled", "a cancelled order is never reopened");
    assert.equal(c.auto_advanced, 0);
  } finally {
    await clean(ctx);
  }
});
