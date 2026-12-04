// Owner dashboard fixes against the auth harness (8790): an edit doesn't turn "Out today" into a lasting
// sold out, the day's numbers leave cancelled orders out like Sales does, two "Add a table" taps at once
// both land, and the board reads order lines only for the orders it returns.

import test from "node:test";
import assert from "node:assert/strict";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };

const skip = (await fetch(`${AUTH}/primary`).then((r) => r.ok).catch(() => false)) ? false : `auth harness not reachable at ${AUTH}`;

const post = (path, body) => fetch(`${AUTH}${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body || {}) });
const ago = (minutes) => new Date(Date.now() - minutes * 60 * 1000).toISOString();

async function seed(serviceMode = "counter") {
  const res = await post("/seed", { serviceMode });
  assert.equal(res.status, 200);
  return res.json();
}

async function owner(slug) {
  const res = await post(`/api/cafes/${slug}/admin/login`, { password: HARNESS_OWNER_PASSWORD });
  assert.equal(res.status, 200, `sign-in answered ${res.status}`);
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const cookie = (list[0] || res.headers.get("set-cookie") || "").split(";")[0];
  const session = await (await fetch(`${AUTH}/api/cafes/${slug}/admin/session`, { headers: { cookie } })).json();
  const headers = { ...JSON_HEADERS, cookie, origin: AUTH, "x-csrf-token": session.csrfToken };
  const base = `${AUTH}/api/cafes/${slug}/admin`;
  return {
    cookie,
    patchItem: (id, body) => fetch(`${base}/menu/${id}`, { method: "PATCH", headers, body: JSON.stringify(body) }),
    menu: async () => (await (await fetch(`${base}/menu`, { headers: { cookie } })).json()).items,
    board: async () => (await fetch(`${base}/orders`, { headers: { cookie } })).json(),
    addTable: () => fetch(`${base}/tables`, { method: "POST", headers, body: "{}" }),
    tables: async () => (await (await fetch(`${base}/tables`, { headers: { cookie } })).json()).tables,
  };
}

test("editing an Out today item keeps its midnight return; switching it on clears it", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed();
  try {
    const o = await owner(cafe.slug);
    const item = async () => (await o.menu()).find((row) => row.id === cafe.itemId);
    assert.equal((await o.patchItem(cafe.itemId, { available: false, today: true })).status, 200);
    assert.equal((await item()).offToday, true);

    const edited = await o.patchItem(cafe.itemId, { name: "x", available: false });
    assert.equal(edited.status, 200);
    const after = await item();
    assert.equal(after.name, "x");
    assert.equal(after.available, false);
    assert.equal(after.offToday, true, "still comes back at midnight, not sold out for good");

    assert.equal((await o.patchItem(cafe.itemId, { available: true })).status, 200);
    const on = await item();
    assert.equal(on.available, true);
    assert.equal(on.offToday, false);
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});

test("the day's numbers leave out a cancelled paid order, and the average is sales over paid orders", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed();
  try {
    const t = cafe.cafeId;
    const rows = [
      { id: `ON${t}`, status: "served", paymentStatus: "confirmed", paidAt: ago(1), createdAt: ago(5), totalCents: 10000 },
      { id: `CT${t}`, status: "served", paymentStatus: "counter", paidAt: ago(1), createdAt: ago(6), totalCents: 20000 },
      { id: `CX${t}`, status: "cancelled", paymentStatus: "confirmed", paidAt: ago(1), createdAt: ago(7), totalCents: 50000 },
      { id: `UP${t}`, status: "new", paymentStatus: "unpaid", createdAt: ago(2), totalCents: 7000 },
    ];
    assert.equal((await post("/orders-bulk", { cafeId: cafe.cafeId, rows })).status, 200);
    const { statistics: s } = await (await owner(cafe.slug)).board();
    assert.equal(s.orders, 3, "the cancelled one is not an order of the day");
    assert.equal(s.collectedCents, 30000);
    assert.equal(s.settledOrders, 2);
    assert.equal(s.onlineCents, 10000);
    assert.equal(s.counterCents, 20000);
    assert.equal(s.averageCents, 15000, "(10,000 + 20,000) / 2");
    assert.equal(s.pendingCents, 7000);
    assert.equal("openOrders" in s, false, "the unused open count is gone");
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});

test("two Add a table taps at once both land, with different ids and numbers", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed("tables");
  try {
    const o = await owner(cafe.slug);
    const before = (await o.tables()).length;
    const [a, b] = await Promise.all([o.addTable(), o.addTable()]);
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    const [ta, tb] = [(await a.json()).table, (await b.json()).table];
    assert.notEqual(ta.id, tb.id);
    const list = await o.tables();
    assert.equal(list.length, before + 2);
    assert.equal(new Set(list.map((table) => table.id)).size, list.length, "no duplicate ids");
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});

test("the board reads order lines only for the orders it returns", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed();
  try {
    const t = cafe.cafeId;
    const rows = [];
    for (let i = 0; i < 105; i += 1) {
      rows.push({ id: `L${t}X${i}`, status: "served", paymentStatus: "confirmed", paidAt: ago(200 - i), createdAt: ago(200 - i), withItem: true });
    }
    for (let i = 0; i < rows.length; i += 15) {
      assert.equal((await post("/orders-bulk", { cafeId: cafe.cafeId, rows: rows.slice(i, i + 15) })).status, 200);
    }
    const o = await owner(cafe.slug);
    const probe = await (await post("/board-rows", { slug: cafe.slug, cookie: o.cookie })).json();
    assert.equal(probe.status, 200);
    assert.equal(probe.body.orders.length, 100);
    const lines = probe.statements.find((s) => /FROM order_items oi/.test(s.sql));
    assert.ok(lines, "the lines query ran");
    assert.equal(lines.rows, 100, "one line per returned order, not the 105 of the last 24 hours");
    assert.ok(probe.body.orders.every((order) => order.items.length === 1));
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});
