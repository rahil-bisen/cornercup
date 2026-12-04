// Today's menu: the owner marks an item out for today, the customer menu and ordering treat it as sold
// out, a second tap brings it back, and the café's midnight brings it back on its own. Runs against the
// auth harness (8790) with its own disposable D1, like menu.edit.test.mjs.

import test from "node:test";
import assert from "node:assert/strict";

const H = process.env.HARNESS_URL || "http://127.0.0.1:8789";
const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };

const skip = (await fetch(`${AUTH}/primary`).then((r) => r.ok).catch(() => false)) ? false : `auth harness not reachable at ${AUTH}`;

async function post(base, path, body) {
  return fetch(`${base}${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body || {}) });
}

async function seed() {
  const res = await post(H, "/seed", { serviceMode: "counter" });
  assert.equal(res.status, 200, `/seed answered ${res.status}`);
  return res.json();
}

async function login(slug) {
  const res = await post(AUTH, `/api/cafes/${slug}/admin/login`, { password: "harness-owner-password" });
  assert.equal(res.status, 200, `sign-in answered ${res.status}`);
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  return (list[0] || res.headers.get("set-cookie") || "").split(";")[0];
}

async function owner(slug) {
  const cookie = await login(slug);
  const session = await (await fetch(`${AUTH}/api/cafes/${slug}/admin/session`, { headers: { cookie } })).json();
  const headers = { ...JSON_HEADERS, cookie, origin: AUTH, "x-csrf-token": session.csrfToken };
  return {
    cookie,
    patch: (itemId, body) => fetch(`${AUTH}/api/cafes/${slug}/admin/menu/${itemId}`, { method: "PATCH", headers, body: JSON.stringify(body) }),
    menu: async () => (await (await fetch(`${AUTH}/api/cafes/${slug}/admin/menu`, { headers: { cookie } })).json()).items,
  };
}

async function guestItem(slug, itemId) {
  const res = await fetch(`${AUTH}/api/cafes/${slug}/menu`);
  assert.equal(res.status, 200);
  return (await res.json()).categories.flatMap((c) => c.items).find((item) => item.id === itemId);
}

function order(slug, itemId, key) {
  return fetch(`${AUTH}/api/cafes/${slug}/orders`, {
    method: "POST",
    headers: { ...JSON_HEADERS, "Idempotency-Key": key },
    body: JSON.stringify({ note: "", paymentMethod: "counter", items: [{ itemId, qty: 1, priceCents: 10000 }] }),
  });
}

test("out for today: not orderable, then orderable again after one tap back", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed();
  try {
    const o = await owner(cafe.slug);

    const off = await o.patch(cafe.itemId, { available: false, today: true });
    assert.equal(off.status, 200);
    assert.equal((await off.json()).item.offToday, true);
    assert.equal((await guestItem(cafe.slug, cafe.itemId)).available, false, "the customer menu shows it sold out");
    assert.equal((await order(cafe.slug, cafe.itemId, `today-off-${Date.now()}`)).status, 409, "ordering it is refused");

    const on = await o.patch(cafe.itemId, { available: true });
    assert.equal(on.status, 200);
    assert.equal((await on.json()).item.offToday, false);
    assert.equal((await guestItem(cafe.slug, cafe.itemId)).available, true, "the customer menu offers it again");
    assert.equal((await order(cafe.slug, cafe.itemId, `today-on-${Date.now()}`)).status, 201, "ordering it works again");
  } finally {
    await post(H, "/clean", { cafeId: cafe.cafeId });
  }
});

test("out for today comes back after the café's midnight; the lasting Sold out switch does not", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed();
  try {
    const o = await owner(cafe.slug);

    assert.equal((await o.patch(cafe.itemId, { available: false, today: true })).status, 200);
    // Midnight has passed: the stored deadline is now in the past.
    await post(H, "/item-off-until", { cafeId: cafe.cafeId, itemId: cafe.itemId, offUntil: new Date(Date.now() - 1000).toISOString() });
    assert.equal((await guestItem(cafe.slug, cafe.itemId)).available, true, "back on the customer menu after midnight");
    const item = (await o.menu()).find((row) => row.id === cafe.itemId);
    assert.equal(item.available, true);
    assert.equal(item.offToday, false);

    // The full menu's Sold out switch carries no deadline, so no midnight brings it back.
    assert.equal((await o.patch(cafe.itemId, { available: false })).status, 200);
    assert.equal((await o.menu()).find((row) => row.id === cafe.itemId).offToday, false);
    assert.equal((await guestItem(cafe.slug, cafe.itemId)).available, false, "still sold out");
  } finally {
    await post(H, "/clean", { cafeId: cafe.cafeId });
  }
});

test("today only goes with available", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed();
  try {
    const o = await owner(cafe.slug);
    assert.equal((await o.patch(cafe.itemId, { today: true })).status, 400);
    assert.equal((await o.patch(cafe.itemId, { available: false, today: "yes" })).status, 400);
  } finally {
    await post(H, "/clean", { cafeId: cafe.cafeId });
  }
});

test("Out of stock from an order on the board: the item stops being orderable at once and the unpaid order is flagged", { skip, timeout: 30_000 }, async () => {
  const cafe = await seed();
  try {
    const o = await owner(cafe.slug);
    const placed = await order(cafe.slug, cafe.itemId, `stock-${Date.now()}`);
    assert.equal(placed.status, 201);
    const { orderId } = await placed.json().then((b) => ({ orderId: b.id || (b.order && b.order.id) }));

    const board = async () => {
      const res = await fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/orders`, { headers: { cookie: o.cookie } });
      assert.equal(res.status, 200);
      return (await res.json()).orders.find((row) => row.id === orderId);
    };
    const line = (await board()).items[0];
    assert.equal(line.menuItemId, cafe.itemId, "the ticket line names its menu item");
    assert.equal(line.outOfStock, false);

    // The board's button sends exactly this, using the id from the ticket line.
    assert.equal((await o.patch(line.menuItemId, { available: false, today: true })).status, 200);
    assert.equal((await guestItem(cafe.slug, cafe.itemId)).available, false, "the customer menu shows it sold out");
    assert.equal((await order(cafe.slug, cafe.itemId, `stock-after-${Date.now()}`)).status, 409, "ordering it is refused");
    assert.equal((await board()).items[0].outOfStock, true, "the open order shows the line as out of stock");
    assert.equal((await o.menu()).find((row) => row.id === cafe.itemId).offToday, true, "the same switch as Today's menu");
  } finally {
    await post(H, "/clean", { cafeId: cafe.cafeId });
  }
});
