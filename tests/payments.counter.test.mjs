// Pay at the counter, end to end on the auth harness (8790): a guest choosing the counter is a promise,
// not money. Only staff pressing "Payment received" counts as cash collected in the daily totals, and
// that button can never overwrite a payment already confirmed online.
import test from "node:test";
import assert from "node:assert/strict";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };

const post = (path, body, headers = {}) =>
  fetch(`${AUTH}${path}`, { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body ?? {}) });

async function seed() {
  const res = await post("/seed", { serviceMode: "counter" });
  assert.equal(res.status, 200);
  return res.json();
}

async function order(cafe) {
  const res = await fetch(`${AUTH}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...JSON_HEADERS, "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

const raw = async (cafe, orderId) => (await (await post("/order-raw", { cafeId: cafe.cafeId, orderId })).json()).order;

const chooseCounter = (cafe, placed) =>
  fetch(`${AUTH}/api/cafes/${cafe.slug}/orders/${encodeURIComponent(placed.order.id)}/payment`, {
    method: "POST",
    headers: { ...JSON_HEADERS, "x-order-token": placed.trackToken },
    body: JSON.stringify({ status: "counter" }),
  });

async function staff(cafe) {
  const login = await post(`/api/cafes/${cafe.slug}/admin/login`, { password: HARNESS_OWNER_PASSWORD });
  assert.equal(login.status, 200);
  const cookie = (login.headers.getSetCookie?.() || [])[0]?.split(";")[0] || "";
  const session = await (await fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/session`, { headers: { cookie } })).json();
  const headers = { ...JSON_HEADERS, cookie, origin: AUTH, "x-csrf-token": session.csrfToken };
  return {
    setPayment: (orderId, paymentStatus) =>
      fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/orders/${orderId}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ paymentStatus }),
      }),
    totals: async () => (await (await fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/orders`, { headers: { cookie } })).json()).statistics,
  };
}

test("a guest choosing the counter is still owed, until staff press Payment received", async () => {
  const cafe = await seed();
  try {
    const owner = await staff(cafe);
    const first = await order(cafe);
    const second = await order(cafe);
    const price = (await raw(cafe, first.order.id)).total_cents;

    const chose = await chooseCounter(cafe, second);
    assert.deepEqual(await chose.json(), { ok: true, paymentStatus: "unpaid", paymentMethod: "counter" });

    let totals = await owner.totals();
    assert.equal(totals.collectedCents, 0, "a promise to pay is not cash collected");
    assert.equal(totals.counterCents, 0);
    assert.equal(totals.settledOrders, 0);
    assert.equal(totals.pendingCents, 2 * price, "both bills are still owed");

    assert.equal((await owner.setPayment(second.order.id, "counter")).status, 200);
    totals = await owner.totals();
    assert.equal(totals.collectedCents, price, "staff took the cash: now it counts");
    assert.equal(totals.counterCents, price);
    assert.equal(totals.settledOrders, 1);
    assert.equal(totals.pendingCents, price);

    // A guest pressing "pay at counter" again after staff took the money changes nothing.
    const paidRow = await raw(cafe, second.order.id);
    const again = await chooseCounter(cafe, second);
    assert.deepEqual(await again.json(), { ok: true, paymentStatus: "counter" });
    const after = await raw(cafe, second.order.id);
    assert.equal(after.payment_status, "counter");
    assert.equal(after.paid_at, paidRow.paid_at, "the cash payment stays recorded");
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});

test("older rows where a guest only chose the counter are not counted as collected", async () => {
  const cafe = await seed();
  try {
    const owner = await staff(cafe);
    const placed = await order(cafe);
    const price = (await raw(cafe, placed.order.id)).total_cents;
    await post("/legacy-counter-choice", { cafeId: cafe.cafeId, orderId: placed.order.id });

    const totals = await owner.totals();
    assert.equal(totals.collectedCents, 0);
    assert.equal(totals.counterCents, 0);
    assert.equal(totals.pendingCents, price);
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});

test("staff Payment received never overwrites a payment confirmed online", async () => {
  const cafe = await seed();
  try {
    const owner = await staff(cafe);
    const placed = await order(cafe);
    const price = (await raw(cafe, placed.order.id)).total_cents;
    assert.equal((await owner.setPayment(placed.order.id, "confirmed")).status, 200);
    const confirmed = await raw(cafe, placed.order.id);

    const refused = await owner.setPayment(placed.order.id, "counter");
    assert.equal(refused.status, 409);
    assert.equal((await refused.json()).code, "payment_already_confirmed");

    const after = await raw(cafe, placed.order.id);
    assert.equal(after.payment_status, "confirmed");
    assert.equal(after.payment_method, confirmed.payment_method, "the online rail is kept");
    assert.equal(after.paid_at, confirmed.paid_at, "and its time");

    const totals = await owner.totals();
    assert.equal(totals.onlineCents, price);
    assert.equal(totals.counterCents, 0, "never counted twice, never moved to cash");
    assert.equal(totals.collectedCents, price);
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});
