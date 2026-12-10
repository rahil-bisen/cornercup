// Nothing piles up forever: the hourly job cancels abandoned unpaid tickets in every open status (and
// "guest says paid" ones staff never checked), clears any backlog in one run, and purges expired
// sessions, tokens and rate-limit rows. Runs against the harnesses like orders.expire.test.mjs.

import test from "node:test";
import assert from "node:assert/strict";

const H = process.env.HARNESS_URL || "http://127.0.0.1:8789";
const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const skip = (await fetch(`${AUTH}/primary`).then((r) => r.ok).catch(() => false)) ? false : `auth harness not reachable at ${AUTH}`;

const post = async (path, body) =>
  (await fetch(`${H}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) })).json();
const HOUR = 60 * 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

async function withCafe(fn) {
  const cafe = await post("/seed", { serviceMode: "counter" });
  try {
    await fn(cafe, async (orderId) => (await post("/order-raw", { cafeId: cafe.cafeId, orderId })).order);
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
}

test("unpaid tickets in any open status expire; paid, served and young ones are left alone", { skip, timeout: 60_000 }, () =>
  withCafe(async (cafe, read) => {
    const p = `pile-${Date.now()}`;
    const old = ago(25 * HOUR);
    const rows = [
      { id: `${p}-ready`, status: "ready", paymentStatus: "unpaid", createdAt: old },
      { id: `${p}-preparing`, status: "preparing", paymentStatus: "failed", createdAt: old },
      { id: `${p}-ready-paid`, status: "ready", paymentStatus: "confirmed", paidAt: old, createdAt: old },
      { id: `${p}-ready-counter-paid`, status: "ready", paymentStatus: "counter", paidAt: old, createdAt: old },
      { id: `${p}-served`, status: "served", paymentStatus: "unpaid", createdAt: old },
      { id: `${p}-young`, status: "ready", paymentStatus: "unpaid", createdAt: ago(23 * HOUR) },
    ];
    await post("/orders-bulk", { cafeId: cafe.cafeId, rows });
    const { cancelled } = await post("/expire-unpaid");

    for (const id of [`${p}-ready`, `${p}-preparing`]) {
      const row = await read(id);
      assert.ok(cancelled.includes(id), id);
      assert.equal(row.status, "cancelled", id);
      assert.equal(row.cancelled_reason, "auto_expired", id);
    }
    for (const [id, status] of [[`${p}-ready-paid`, "ready"], [`${p}-ready-counter-paid`, "ready"], [`${p}-served`, "served"], [`${p}-young`, "ready"]]) {
      const row = await read(id);
      assert.ok(!cancelled.includes(id), id);
      assert.equal(row.status, status, `${id} untouched`);
      assert.equal(row.cancelled_reason, null, id);
    }
  }));

test("a 'guest says paid' ticket expires as unverified, with every payment field unchanged", { skip, timeout: 60_000 }, () =>
  withCafe(async (cafe, read) => {
    const id = `pile-sub-${Date.now()}`;
    await post("/orders-bulk", { cafeId: cafe.cafeId, rows: [{ id, status: "ready", paymentStatus: "submitted", createdAt: ago(30 * HOUR) }] });
    const before = await read(id);
    const { cancelled } = await post("/expire-unpaid");
    const after = await read(id);
    assert.ok(cancelled.includes(id));
    assert.equal(after.status, "cancelled");
    assert.equal(after.cancelled_reason, "auto_expired_unverified");
    for (const field of ["payment_status", "payment_method", "paid_at", "paid_cents", "payment_ref", "payment_txn"]) {
      assert.deepEqual(after[field], before[field], `${field} unchanged`);
    }
    assert.equal(after.payment_status, "submitted");
  }));

test("a backlog of 450 stale tickets clears in one run", { skip, timeout: 120_000 }, () =>
  withCafe(async (cafe, read) => {
    const p = `pile-bulk-${Date.now()}`;
    const ids = Array.from({ length: 450 }, (_, i) => `${p}-${String(i).padStart(3, "0")}`);
    for (let i = 0; i < ids.length; i += 20) {
      await post("/orders-bulk", { cafeId: cafe.cafeId, rows: ids.slice(i, i + 20).map((id) => ({ id, status: "new", paymentStatus: "unpaid", createdAt: ago(26 * HOUR) })) });
    }
    const { cancelled } = await post("/expire-unpaid");
    const mine = new Set(cancelled.filter((id) => id.startsWith(p)));
    assert.equal(mine.size, 450, "every one in a single run (more than two batches of 200)");
    assert.equal((await read(ids[449])).status, "cancelled");
  }));

test("expired sessions, CSRF tokens and rate-limit rows are purged; live ones stay", { skip, timeout: 60_000 }, () =>
  withCafe(async (cafe) => {
    const p = `purge-${Date.now()}`;
    await post("/purge-seed", { cafeId: cafe.cafeId, prefix: p });
    await post("/rate-limit/seed", { key: `${p}-dead`, expires: Date.now() - 60_000 });
    await post("/rate-limit/seed", { key: `${p}-live`, expires: Date.now() + HOUR });

    const result = await post("/purge-expired");
    assert.equal(result.finished, true);
    assert.ok(result.total >= 4);

    const left = await post("/purge-check", { prefix: p });
    assert.deepEqual(left, { owner_sessions: ["live"], operator_sessions: ["live"], csrf_tokens: ["live"] });
    assert.equal((await post("/rate-limit/row", { key: `${p}-dead` })).row, null, "dead rate-limit row gone");
    assert.ok((await post("/rate-limit/row", { key: `${p}-live` })).row, "live rate-limit row kept");
    await post("/purge-check", { prefix: p, remove: true }); // leave no seeded live rows behind
  }));

// A "guest says paid" ticket with a Cashfree order is asked about at the gateway before it is cancelled.
test("a 'guest says paid' Cashfree ticket is confirmed, not cancelled, when the gateway says it was paid", { skip, timeout: 60_000 }, async () => {
  const api = (path, body) => fetch(`${AUTH}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
  const setUp = async () => {
    const cafe = await api("/seed", { serviceMode: "counter" });
    const res = await fetch(`${AUTH}/api/cafes/${cafe.slug}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: AUTH, "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
    });
    const { order, trackToken } = await res.json();
    const created = await api("/razorpay-probe", {
      env: { PAYMENT_PROVIDER: "cashfree" },
      path: `/api/cafes/${cafe.slug}/orders/${order.id}/payment/cashfree`,
      headers: { "x-order-token": trackToken },
      body: { phone: "9876543210" },
      gateway: { response: { order_id: order.id, payment_session_id: "session_harness", order_status: "ACTIVE" } },
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal((await api("/staff-order-update", { cafeId: cafe.cafeId, orderId: order.id, paymentStatus: "submitted" })).changes, 1);
    await api("/order-created-at", { cafeId: cafe.cafeId, orderId: order.id, createdAt: ago(25 * HOUR) });
    return { cafe, order, read: async () => (await api("/order-raw", { cafeId: cafe.cafeId, orderId: order.id })).order };
  };

  const paid = await setUp();
  try {
    const rupees = paid.order.totalCents / 100;
    const run = await api("/expire-with-gateway", {
      gateway: { response: [{ cf_payment_id: 7770001, payment_status: "SUCCESS", payment_amount: rupees, payment_currency: "INR", payment_group: "upi" }] },
    });
    assert.ok(!run.cancelled.includes(paid.order.id));
    assert.ok(run.gateway.some((c) => c.url.includes(`/orders/`) && c.url.endsWith("/payments")), "the gateway was asked");
    const row = await paid.read();
    assert.equal(row.payment_status, "confirmed", "confirmed through the usual path");
    assert.notEqual(row.status, "cancelled");
  } finally {
    await api("/clean", { cafeId: paid.cafe.cafeId });
  }

  const unpaid = await setUp();
  try {
    const run = await api("/expire-with-gateway", { gateway: { response: [] } });
    assert.ok(run.cancelled.includes(unpaid.order.id), "no payment at the gateway: cancelled as unverified");
    const row = await unpaid.read();
    assert.equal(row.cancelled_reason, "auto_expired_unverified");
    assert.equal(row.payment_status, "submitted");
  } finally {
    await api("/clean", { cafeId: unpaid.cafe.cafeId });
  }
});
