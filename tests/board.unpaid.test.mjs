// The owner board under a busy day: tickets staff still have to act on stay among the 100 it keeps,
// today's unpaid count matches what is owed, and a counter café's "Paid & handed over" is one PATCH that
// both serves and settles the ticket. Runs against the auth harness (8790), like menu.today.test.mjs.

import test from "node:test";
import assert from "node:assert/strict";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };

const skip = (await fetch(`${AUTH}/primary`).then((r) => r.ok).catch(() => false)) ? false : `auth harness not reachable at ${AUTH}`;

const post = (path, body) => fetch(`${AUTH}${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body || {}) });

async function owner(slug) {
  const res = await post(`/api/cafes/${slug}/admin/login`, { password: HARNESS_OWNER_PASSWORD });
  assert.equal(res.status, 200, `sign-in answered ${res.status}`);
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const cookie = (list[0] || res.headers.get("set-cookie") || "").split(";")[0];
  const session = await (await fetch(`${AUTH}/api/cafes/${slug}/admin/session`, { headers: { cookie } })).json();
  const headers = { ...JSON_HEADERS, cookie, origin: AUTH, "x-csrf-token": session.csrfToken };
  return {
    board: async () => (await fetch(`${AUTH}/api/cafes/${slug}/admin/orders`, { headers: { cookie } })).json(),
    patch: (id, body) => fetch(`${AUTH}/api/cafes/${slug}/admin/orders/${id}`, { method: "PATCH", headers, body: JSON.stringify(body) }),
  };
}

const ago = (minutes) => new Date(Date.now() - minutes * 60 * 1000).toISOString();

test("with 110 served and paid orders, an older served-but-unpaid one is still on the board", { skip, timeout: 30_000 }, async () => {
  const cafe = await (await post("/seed", { serviceMode: "counter" })).json();
  try {
    const tag = cafe.cafeId;
    const rows = [{ id: `OWE${tag}`, status: "served", paymentStatus: "unpaid", createdAt: ago(300) }];
    for (let i = 0; i < 110; i += 1) {
      rows.push({ id: `PAID${tag}X${i}`, status: "served", paymentStatus: "confirmed", paidAt: ago(100 - i / 2), createdAt: ago(100 - i / 2) });
    }
    // The harness caps a request body, so the rows go in a few at a time.
    for (let i = 0; i < rows.length; i += 15) {
      assert.equal((await post("/orders-bulk", { cafeId: cafe.cafeId, rows: rows.slice(i, i + 15) })).status, 200);
    }

    const { orders } = await (await owner(cafe.slug)).board();
    assert.equal(orders.length, 100);
    assert.ok(orders.some((o) => o.id === `OWE${tag}`), "the ticket that still owes money is kept");
    const times = orders.map((o) => o.createdAt);
    assert.deepEqual(times, [...times].sort().reverse(), "still newest first");
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});

test("stats.unpaidOrders counts today's orders not paid and not cancelled", { skip, timeout: 30_000 }, async () => {
  const cafe = await (await post("/seed", { serviceMode: "counter" })).json();
  try {
    const tag = cafe.cafeId;
    const rows = [
      { id: `U1X${tag}`, status: "new", paymentStatus: "unpaid", createdAt: ago(1) },
      { id: `U2X${tag}`, status: "served", paymentStatus: "unpaid", createdAt: ago(2) },
      { id: `U3X${tag}`, status: "ready", paymentStatus: "failed", createdAt: ago(3) },
      { id: `P1X${tag}`, status: "preparing", paymentStatus: "confirmed", paidAt: ago(1), createdAt: ago(4) },
      { id: `P2X${tag}`, status: "served", paymentStatus: "counter", paidAt: ago(1), createdAt: ago(5) },
      { id: `C1X${tag}`, status: "cancelled", paymentStatus: "unpaid", createdAt: ago(6) },
    ];
    assert.equal((await post("/orders-bulk", { cafeId: cafe.cafeId, rows })).status, 200);
    const { statistics } = await (await owner(cafe.slug)).board();
    assert.equal(statistics.unpaidOrders, 3, "two unpaid and one failed; paid and cancelled don't count");
    assert.equal(statistics.pendingCents, 30000);
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});

test("one PATCH from ready with status served and paymentStatus counter serves and settles the ticket", { skip, timeout: 30_000 }, async () => {
  const cafe = await (await post("/seed", { serviceMode: "counter" })).json();
  try {
    const id = `RDY${cafe.cafeId}`;
    await post("/orders-bulk", { cafeId: cafe.cafeId, rows: [{ id, status: "ready", paymentStatus: "unpaid", createdAt: ago(5) }] });
    const o = await owner(cafe.slug);
    const res = await o.patch(id, { status: "served", expectedStatus: "ready", paymentStatus: "counter" });
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
    const row = (await (await post("/order-raw", { cafeId: cafe.cafeId, orderId: id })).json()).order;
    assert.equal(row.status, "served");
    assert.equal(row.payment_status, "counter");
    assert.ok(row.paid_at, "marked paid");
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});
