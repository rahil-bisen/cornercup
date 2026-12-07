// The sales report routes over the real Worker (auth harness, 8790): owner sign-in required, bad input
// refused, a real paid order counted, and the CSV served as a download.
import test from "node:test";
import assert from "node:assert/strict";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
const JSON_HEADERS = { "content-type": "application/json" };
const post = (path, body, headers = {}) =>
  fetch(`${AUTH}${path}`, { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body ?? {}) });

async function cafeWithOwner() {
  const cafe = await (await post("/seed", { serviceMode: "counter" })).json();
  const login = await post(`/api/cafes/${cafe.slug}/admin/login`, { password: HARNESS_OWNER_PASSWORD });
  assert.equal(login.status, 200);
  const cookie = (login.headers.getSetCookie?.() || [])[0]?.split(";")[0] || "";
  const session = await (await fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/session`, { headers: { cookie } })).json();
  const get = (path) => fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/${path}`, { headers: { cookie } });
  const patch = (path, body) =>
    fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/${path}`, {
      method: "PATCH",
      headers: { ...JSON_HEADERS, cookie, origin: AUTH, "x-csrf-token": session.csrfToken },
      body: JSON.stringify(body),
    });
  return { cafe, get, patch };
}

const clean = (cafe) => post("/clean", { cafeId: cafe.cafeId });

test("the sales report needs an owner session", async () => {
  const { cafe } = await cafeWithOwner();
  try {
    for (const path of ["sales?period=day", "sales.csv?period=day"]) {
      const res = await fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/${path}`);
      assert.equal(res.status, 401, path);
    }
  } finally {
    await clean(cafe);
  }
});

test("an invalid period or date is a 400", async () => {
  const ctx = await cafeWithOwner();
  try {
    for (const q of ["period=week", "period=day&date=2026-13-01", "period=day&date=2026-02-30", "period=month&date=2026", "period=year&date=1999", "period=year&date=20x6"]) {
      assert.equal((await ctx.get(`sales?${q}`)).status, 400, q);
      assert.equal((await ctx.get(`sales.csv?${q}`)).status, 400, `csv ${q}`);
    }
  } finally {
    await clean(ctx.cafe);
  }
});

test("today's report counts a paid order once staff take the money, and the CSV downloads", async () => {
  const ctx = await cafeWithOwner();
  try {
    const placed = await fetch(`${AUTH}/api/cafes/${ctx.cafe.slug}/orders`, {
      method: "POST",
      headers: { ...JSON_HEADERS, "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ paymentMethod: "counter", items: [{ itemId: ctx.cafe.itemId, qty: 2 }] }),
    });
    assert.equal(placed.status, 201);
    const { order } = await placed.json();

    const before = await (await ctx.get("sales?period=day")).json();
    assert.equal(before.salesCents, 0, "not a sale until it is paid");
    assert.equal(before.unpaidCents, order.totalCents);
    assert.equal(before.series.length, 24);

    assert.equal((await ctx.patch(`orders/${order.id}`, { paymentStatus: "counter" })).status, 200);
    const after = await (await ctx.get("sales?period=day")).json();
    assert.equal(after.salesCents, order.totalCents);
    assert.equal(after.counterCents, order.totalCents);
    assert.equal(after.unpaidCents, 0);
    assert.equal(after.orders, 1);
    assert.equal(after.topItems[0].qty, 2);
    assert.match(after.date, /^\d{4}-\d{2}-\d{2}$/, "defaults to the café's today");

    const month = await (await ctx.get(`sales?period=month&date=${after.date.slice(0, 7)}`)).json();
    assert.equal(month.salesCents, order.totalCents);

    const csv = await ctx.get(`sales.csv?period=day&date=${after.date}`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /^text\/csv/);
    assert.match(csv.headers.get("content-disposition"), new RegExp(`attachment; filename="sales-${ctx.cafe.slug}-${after.date}\\.csv"`));
    assert.equal(csv.headers.get("cache-control"), "private, no-store");
    // Read the raw bytes: fetch's .text() would quietly drop the byte-order mark Excel needs.
    const bytes = new Uint8Array(await csv.arrayBuffer());
    assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], "UTF-8 byte-order mark");
    const lines = new TextDecoder().decode(bytes).trim().split("\r\n");
    assert.equal(lines.length, 2, "header and the one order");
    assert.match(lines[1], /"counter","counter","new"$/);
  } finally {
    await clean(ctx.cafe);
  }
});
