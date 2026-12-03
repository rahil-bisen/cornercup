// Location check against prank and from-home orders. A soft signal: pay-at-counter orders away from
// the café (or without a location) are refused, online UPI orders always go through, and the order
// keeps only a verdict and a rounded distance, never coordinates. The HTTP cases run on the auth
// harness (8790), where /razorpay-probe can switch the deployment to Cashfree for an online order.
import test from "node:test";
import assert from "node:assert/strict";
import { cafeLocation, distanceM, judgeFix, locationDecision, readGuestFix } from "../worker/location.js";

const H = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };

let alive = false;
try {
  alive = (await fetch(`${H}/api/health`, { signal: AbortSignal.timeout(1500) })).status < 600;
} catch {
  alive = false;
}
const skip = alive ? false : `harness not reachable at ${H}`;

// The café's point, and spots roughly 0 m, 222 m and 1.1 km due north of it.
const CAFE = { lat: 12.9716, lng: 77.5946 };
const AT = { lat: CAFE.lat, lng: CAFE.lng };
const EDGE = { lat: CAFE.lat + 0.002, lng: CAFE.lng };
const FAR = { lat: CAFE.lat + 0.01, lng: CAFE.lng };

const post = (path, body) =>
  fetch(`${H}${path}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body ?? {}) }).then((r) => r.json());

async function cafeWith({ check = "pay_at_counter_only", radius = 150, point = true } = {}) {
  const cafe = await post("/seed", { serviceMode: "counter" });
  await post("/cafe-location", { cafeId: cafe.cafeId, lat: point ? CAFE.lat : null, lng: point ? CAFE.lng : null, radius, check });
  return cafe;
}

const orderBody = (cafe, extra = {}, paymentMethod = "counter") => ({
  note: "",
  paymentMethod,
  items: [{ itemId: cafe.itemId, qty: 1 }],
  ...extra,
});

async function counterOrder(cafe, extra) {
  const res = await fetch(`${H}/api/cafes/${cafe.slug}/orders`, {
    method: "POST",
    headers: { ...JSON_HEADERS, origin: H, "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify(orderBody(cafe, extra)),
  });
  return { status: res.status, body: await res.json() };
}

// An online (Cashfree UPI) order: the same route with the deployment switched to Cashfree.
const onlineOrder = (cafe, extra) =>
  post("/razorpay-probe", {
    env: { PAYMENT_PROVIDER: "cashfree" },
    path: `/api/cafes/${cafe.slug}/orders`,
    headers: { origin: H, "Idempotency-Key": crypto.randomUUID() },
    body: orderBody(cafe, extra, "cashfree"),
  });

const orderCount = async (cafe) => (await post("/order-count", { cafeId: cafe.cafeId })).count;
const raw = async (cafe, orderId) => (await post("/order-raw", { cafeId: cafe.cafeId, orderId })).order;
const fix = (spot, accuracy = 10) => ({ location: { ...spot, accuracy } });

/* ------------------------------------------------------------ pure rules */

test("distance and the inside rule: radius plus capped accuracy", () => {
  assert.ok(Math.abs(distanceM(CAFE, EDGE) - 222) < 2);
  const place = { ...CAFE, radiusM: 150 };
  assert.equal(judgeFix(place, { ...AT, accuracy: 5 }).verdict, "inside");
  assert.equal(judgeFix(place, { ...EDGE, accuracy: 10 }).verdict, "outside");
  assert.equal(judgeFix(place, { ...EDGE, accuracy: 80 }).verdict, "inside", "a poor fix near the edge counts as here");
  assert.equal(judgeFix(place, { ...FAR, accuracy: 5000 }).verdict, "outside", "slack is capped at 100 m");
  assert.equal(judgeFix(place, { ...EDGE, accuracy: 10 }).distanceM, 220, "distance rounded to 10 m");
});

test("malformed fixes are errors, never 'no location'", () => {
  for (const location of [
    { lat: NaN, lng: 77, accuracy: 10 },
    { lat: 999, lng: 77, accuracy: 10 },
    { lat: 12, lng: 181, accuracy: 10 },
    { lat: "12.97", lng: "77.59", accuracy: 10 },
    { lat: 12, lng: 77, accuracy: -1 },
    { lat: 12, lng: 77, accuracy: "10" },
    { lat: 12, lng: 77 },
    "12,77",
  ]) {
    assert.ok(readGuestFix({ location }).error, JSON.stringify(location));
  }
  // A client verdict is not a thing the server reads.
  const place = cafeLocation({ location_lat: CAFE.lat, location_lng: CAFE.lng, location_radius_m: 150, location_check: "pay_at_counter_only" });
  assert.equal(locationDecision(place, { verdict: "inside" }, "counter").code, "location_required");
});

test("no saved point means the check is off, whatever the mode", () => {
  assert.equal(cafeLocation({ location_check: "all_orders" }).check, "off");
  assert.equal(cafeLocation({ location_lat: CAFE.lat, location_lng: CAFE.lng, location_check: "all_orders" }).check, "all_orders");
});

/* ------------------------------------------------------------- the routes */

test("inside the radius: a pay-at-counter order is accepted and marked inside", { skip }, async () => {
  const cafe = await cafeWith();
  const res = await counterOrder(cafe, fix(AT));
  assert.equal(res.status, 201);
  const row = await raw(cafe, res.body.order.id);
  assert.equal(row.location_verdict, "inside");
  assert.equal(row.location_distance_m, 0);
});

test("outside: pay-at-counter is refused with the message, online UPI goes through", { skip }, async () => {
  const cafe = await cafeWith();
  const refused = await counterOrder(cafe, fix(FAR));
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, "location_outside");
  assert.match(refused.body.error, /away from the café\. Pay online with UPI/);
  assert.equal(await orderCount(cafe), 0, "nothing written");

  const online = await onlineOrder(cafe, fix(FAR));
  assert.equal(online.status, 201, JSON.stringify(online.body));
  assert.equal(await orderCount(cafe), 1);
});

test("denied or unavailable: counter refused, UPI accepted and flagged on the board", { skip }, async () => {
  const cafe = await cafeWith({ check: "all_orders" });
  for (const flag of [{ locationDenied: true }, { locationUnavailable: true }, {}]) {
    const refused = await counterOrder(cafe, flag);
    assert.equal(refused.status, 403, JSON.stringify(flag));
    assert.equal(refused.body.code, "location_required");
    assert.match(refused.body.error, /Turn on location, or pay online by UPI/);
  }
  assert.equal(await orderCount(cafe), 0);
  const online = await onlineOrder(cafe, { locationDenied: true });
  assert.equal(online.status, 201);
  const row = await raw(cafe, online.body.order.id);
  assert.equal(row.location_verdict, "denied");

  // That online order can't quietly switch to pay-at-counter afterwards.
  const switched = await fetch(`${H}/api/cafes/${cafe.slug}/orders/${online.body.order.id}/payment`, {
    method: "POST",
    headers: { ...JSON_HEADERS, origin: H, "x-order-token": online.body.trackToken },
    body: JSON.stringify({ status: "counter" }),
  });
  assert.equal(switched.status, 403);
});

test("a poor fix (80 m) near the edge is accepted", { skip }, async () => {
  const cafe = await cafeWith();
  const res = await counterOrder(cafe, fix(EDGE, 80));
  assert.equal(res.status, 201);
  assert.equal((await raw(cafe, res.body.order.id)).location_verdict, "inside");
});

test("invalid coordinates are refused and nothing is written", { skip }, async () => {
  const cafe = await cafeWith();
  for (const location of [{ lat: "NaN", lng: 77.59, accuracy: 10 }, { lat: 999, lng: 77.59, accuracy: 10 }, { lat: "12.97", lng: "77.59", accuracy: 10 }]) {
    const res = await counterOrder(cafe, { location });
    assert.equal(res.status, 400, JSON.stringify(location));
    assert.equal(res.body.code, "location_invalid");
  }
  assert.equal(await orderCount(cafe), 0);
});

test("check off, or no point saved: orders go through exactly as before", { skip }, async () => {
  for (const cafe of [await cafeWith({ check: "off" }), await cafeWith({ point: false })]) {
    const res = await counterOrder(cafe);
    assert.equal(res.status, 201);
    assert.equal((await raw(cafe, res.body.order.id)).location_verdict, "skipped");
  }
});

test("more than 5 'outside' refusals in 10 minutes get the rate-limit reply", { skip }, async () => {
  const cafe = await cafeWith();
  const statuses = [];
  for (let i = 0; i < 6; i += 1) statuses.push((await counterOrder(cafe, fix(FAR))).status);
  assert.deepEqual(statuses, [403, 403, 403, 403, 403, 429]);
});

test("adding items to a counter order follows the same rule", { skip }, async () => {
  const cafe = await cafeWith();
  const placed = await counterOrder(cafe, fix(AT));
  assert.equal(placed.status, 201);
  const add = (extra) =>
    fetch(`${H}/api/cafes/${cafe.slug}/orders/${placed.body.order.id}/items`, {
      method: "POST",
      headers: { ...JSON_HEADERS, origin: H, "x-order-token": placed.body.trackToken, "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ items: [{ itemId: cafe.itemId, qty: 1 }], ...extra }),
    });
  assert.equal((await add(fix(FAR))).status, 403);
  assert.equal((await add({})).status, 403);
  assert.equal((await add(fix(AT))).status, 201);
});

test("no guest coordinates are stored: not in the schema, not in a row", { skip }, async () => {
  const cafe = await cafeWith();
  const odd = { lat: 12.97163, lng: 77.59461 };
  const res = await counterOrder(cafe, fix(odd, 12));
  assert.equal(res.status, 201);
  const row = await raw(cafe, res.body.order.id);
  for (const column of Object.keys(row)) assert.doesNotMatch(column, /lat|lng|lon|accuracy|coord/i, column);
  const text = JSON.stringify(row);
  assert.ok(!text.includes("12.9716") && !text.includes("77.5946"), "no coordinate value in the row");
});
