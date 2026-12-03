// "Add something else" joins the guest's open order instead of starting a new one:
// POST /api/cafes/:slug/orders/:id/items. Same id and queue number, one total, the tracking token as the
// only credential, Idempotency-Key replays add nothing, closed or yesterday's orders refuse, and a paid
// order owes only the new items. Runs against the local harnesses and skips without them.
import test from "node:test";
import assert from "node:assert/strict";

const H = process.env.HARNESS_URL || "http://127.0.0.1:8789";
const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };

async function reachable(base) {
  try {
    return (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) })).status < 600;
  } catch {
    return false;
  }
}
const skip = (await reachable(H)) ? false : `harness not reachable at ${H}`;
const authSkip = (await reachable(AUTH)) ? false : `auth harness not reachable at ${AUTH}`;

const post = (base, path, body) =>
  fetch(`${base}${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body ?? {}) }).then((r) => r.json());

async function placed(base = H) {
  const cafe = await post(base, "/seed", { serviceMode: "counter" });
  const res = await fetch(`${base}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...JSON_HEADERS, origin: base, "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ note: "", paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
  });
  assert.equal(res.status, 201, `checkout answered ${res.status}`);
  const { order, trackToken } = await res.json();
  return { cafe, order, trackToken, base };
}

// An option set to undefined means "send no header", so defaults apply only when the option is absent.
function add(ctx, opts = {}) {
  const { qty = 2 } = opts;
  const token = "token" in opts ? opts.token : ctx.trackToken;
  const key = "key" in opts ? opts.key : crypto.randomUUID();
  const headers = { ...JSON_HEADERS, origin: ctx.base };
  if (token !== undefined) headers["x-order-token"] = token;
  if (key !== undefined) headers["Idempotency-Key"] = key;
  return fetch(`${ctx.base}/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/items`, {
    method: "POST",
    headers,
    body: JSON.stringify({ items: [{ itemId: ctx.cafe.itemId, qty }] }),
  });
}

const state = (ctx, set = {}) => post(ctx.base, "/order-state", { cafeId: ctx.cafe.cafeId, orderId: ctx.order.id, ...set }).then((r) => r.order);
const ordersIn = async (ctx) => (await post(ctx.base, "/order-count", { cafeId: ctx.cafe.cafeId })).count;
const itemRows = async (ctx) => (await post(ctx.base, "/order-items", { cafeId: ctx.cafe.cafeId, orderId: ctx.order.id })).items;

test("adding to an unpaid order keeps its id and number and adds to its total", { skip }, async () => {
  const ctx = await placed();
  const before = await state(ctx);
  const res = await add(ctx);
  assert.equal(res.status, 201);
  const { order } = await res.json();
  assert.equal(order.id, ctx.order.id);
  assert.equal(order.totalCents, 30000);
  assert.equal(order.dueCents, 30000);
  assert.deepEqual(order.items.map((i) => [i.qty, i.round]), [[1, 0], [2, 1]]);
  const after = await state(ctx);
  assert.equal(after.queue_no, before.queue_no);
  assert.equal(after.total_cents, 30000);
  assert.equal(after.add_round, 1);
  assert.equal(after.items_added, 1);
  assert.equal(await ordersIn(ctx), 1, "no new order row");
  assert.equal((await itemRows(ctx)).length, 2);
});

test("a wrong or missing token is refused and writes nothing", { skip }, async () => {
  const ctx = await placed();
  for (const token of [undefined, "", "x".repeat(43)]) {
    const res = await add(ctx, { token });
    assert.equal(res.status, 404, `token ${JSON.stringify(token)}`);
  }
  const other = await placed();
  assert.equal((await add({ ...ctx, trackToken: other.trackToken })).status, 404, "another order's token");
  const row = await state(ctx);
  assert.equal(row.total_cents, 10000);
  assert.equal(row.add_round, 0);
  assert.equal((await itemRows(ctx)).length, 1);
});

test("the same Idempotency-Key adds the items once", { skip }, async () => {
  const ctx = await placed();
  const key = crypto.randomUUID();
  const first = await add(ctx, { key });
  assert.equal(first.status, 201);
  const results = await Promise.all([add(ctx, { key }), add(ctx, { key })]);
  for (const res of results) assert.equal(res.status, 200, "a replay answers the order as it is");
  assert.equal((await state(ctx)).total_cents, 30000);
  assert.equal((await itemRows(ctx)).length, 2);
  // The same key with different items is a different request, not a replay.
  assert.equal((await add(ctx, { key, qty: 5 })).status, 409);
  assert.equal((await add(ctx, { key: undefined })).status, 400, "a key is required");
});

test("served and cancelled orders refuse new items", { skip }, async () => {
  for (const status of ["served", "cancelled"]) {
    const ctx = await placed();
    await state(ctx, { status });
    const res = await add(ctx);
    assert.equal(res.status, 409, status);
    assert.equal((await res.json()).code, "order_closed");
    assert.equal((await state(ctx)).total_cents, 10000);
  }
});

test("an order from a previous business date refuses new items", { skip }, async () => {
  const ctx = await placed();
  await state(ctx, { businessDate: "2020-01-01" });
  const res = await add(ctx);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, "order_closed");
  assert.equal((await itemRows(ctx)).length, 1);
});

test("a paid order owes only the items added after payment", { skip }, async () => {
  const ctx = await placed();
  await state(ctx, { paymentStatus: "counter", paidAt: new Date().toISOString() });
  const res = await add(ctx, { qty: 1 });
  assert.equal(res.status, 201);
  const { order } = await res.json();
  assert.equal(order.totalCents, 20000);
  assert.equal(order.paidCents, 10000);
  assert.equal(order.dueCents, 10000, "balance is the new items only");
  const row = await state(ctx);
  assert.equal(row.paid_cents, 10000, "the earlier payment is kept");
  assert.equal(row.payment_status, "unpaid");
});

test("two guests adding at once each keep their own order and number", { skip }, async () => {
  const a = await placed();
  const b = await placed();
  const [na, nb] = [await state(a), await state(b)];
  const results = await Promise.all([add(a), add(b), add(a), add(b)]);
  for (const res of results) assert.equal(res.status, 201);
  const [ra, rb] = [await state(a), await state(b)];
  assert.equal(ra.queue_no, na.queue_no);
  assert.equal(rb.queue_no, nb.queue_no);
  assert.equal(ra.total_cents, 50000);
  assert.equal(rb.total_cents, 50000);
  assert.equal(ra.add_round, 2);
  assert.equal(await ordersIn(a), 1);
  assert.equal(await ordersIn(b), 1);
});

test("staff marking the order preparing clears the added-items flag", { skip }, async () => {
  const ctx = await placed();
  await state(ctx, { status: "ready" });
  assert.equal((await add(ctx)).status, 201);
  const row = await state(ctx);
  assert.equal(row.status, "preparing", "a ready order goes back on the board");
  assert.equal(row.items_added, 1);
});

test("Cashfree charges a paid order's balance under its own order id", { skip: authSkip }, async () => {
  const ctx = await placed(AUTH);
  await state(ctx, { paymentStatus: "confirmed", paymentMethod: "online", paymentRef: ctx.order.id, paidAt: new Date().toISOString() });
  assert.equal((await add(ctx, { qty: 1 })).status, 201);
  const created = await post(AUTH, "/razorpay-probe", {
    env: { PAYMENT_PROVIDER: "cashfree" },
    path: `/api/cafes/${ctx.cafe.slug}/orders/${ctx.order.id}/payment/cashfree`,
    headers: { "x-order-token": ctx.trackToken },
    body: { phone: "9876543210" },
    gateway: { response: { order_id: `${ctx.order.id}-1`, payment_session_id: "session_harness", order_status: "ACTIVE" } },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const create = created.gateway.find((c) => c.method === "POST" && c.body);
  const sent = JSON.parse(create.body);
  assert.equal(sent.order_id, `${ctx.order.id}-1`);
  assert.equal(sent.order_amount, 100, "only the added item is charged");
});
