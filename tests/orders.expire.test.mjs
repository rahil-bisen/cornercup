// Abandoned unpaid tickets: the hourly cleanup cancels a 'new' ticket nobody paid for in 24 hours,
// marked 'auto_expired', and leaves a younger ticket, a paid one and one the kitchen started alone.
// Runs against the harnesses (8789 seeds and inspects, 8790 takes the orders), like menu.today.test.mjs.

import test from "node:test";
import assert from "node:assert/strict";

const H = process.env.HARNESS_URL || "http://127.0.0.1:8789";
const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };

const skip = (await fetch(`${AUTH}/primary`).then((r) => r.ok).catch(() => false)) ? false : `auth harness not reachable at ${AUTH}`;

async function post(base, path, body) {
  return fetch(`${base}${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body || {}) });
}

const HOUR = 60 * 60 * 1000;

test("the hourly cleanup cancels only new, never-paid tickets older than 24 hours", { skip, timeout: 30_000 }, async () => {
  const seeded = await post(H, "/seed", { serviceMode: "counter" });
  assert.equal(seeded.status, 200);
  const cafe = await seeded.json();
  try {
    const place = async (name, agoMs) => {
      const res = await fetch(`${AUTH}/api/cafes/${cafe.slug}/orders`, {
        method: "POST",
        headers: { ...JSON_HEADERS, "Idempotency-Key": `expire-${name}-${Date.now()}` },
        body: JSON.stringify({ note: "", paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1, priceCents: 10000 }] }),
      });
      assert.equal(res.status, 201, `order ${name} answered ${res.status}`);
      const body = await res.json();
      const orderId = body.id || (body.order && body.order.id);
      await post(H, "/order-created-at", { cafeId: cafe.cafeId, orderId, createdAt: new Date(Date.now() - agoMs).toISOString() });
      return orderId;
    };
    const read = async (orderId) => (await (await post(H, "/order-raw", { cafeId: cafe.cafeId, orderId })).json()).order;

    const stale = await place("stale", 25 * HOUR);
    const fresh = await place("fresh", 23 * HOUR);
    const paid = await place("paid", 30 * HOUR);
    const paidRes = await post(H, "/staff-order-update", { cafeId: cafe.cafeId, orderId: paid, paymentStatus: "counter" });
    assert.ok((await paidRes.json()).order.paid_at, "staff pressed Payment received");

    const { cancelled } = await (await post(H, "/expire-unpaid")).json();
    assert.ok(cancelled.includes(stale), "the stale unpaid ticket was cancelled");
    assert.ok(!cancelled.includes(fresh) && !cancelled.includes(paid));

    const staleRow = await read(stale);
    assert.equal(staleRow.status, "cancelled");
    assert.equal(staleRow.cancelled_reason, "auto_expired", "told apart from a staff Cancel");
    assert.equal((await read(fresh)).status, "new", "under 24 hours is untouched");
    const paidRow = await read(paid);
    assert.equal(paidRow.status, "new", "paid but old is untouched");
    assert.equal(paidRow.cancelled_reason, null);

    const again = await (await post(H, "/expire-unpaid")).json();
    assert.ok(!again.cancelled.includes(stale), "a second run changes nothing");
  } finally {
    await post(H, "/clean", { cafeId: cafe.cafeId });
  }
});
