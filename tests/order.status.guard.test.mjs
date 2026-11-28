// A staff status change only applies to the status it was made against, so two staff members acting on
// the same ticket at once can't silently overwrite each other. SQL level (the production statement on
// SQLite, for the window between the handler's read and its write) and HTTP (the real route).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA, MIGRATIONS, POST_MIGRATIONS } from "../worker/db.js";
import { staffOrderUpdateStatement } from "../worker/orders.js";
import { HARNESS_OWNER_PASSWORD } from "./harness/credentials.mjs";

function freshDatabase() {
  const db = new DatabaseSync(":memory:");
  for (const sql of SCHEMA) db.exec(sql);
  for (const sql of MIGRATIONS) {
    try {
      db.exec(sql);
    } catch (err) {
      if (!/duplicate column name/i.test(String(err.message || err))) throw err;
    }
  }
  for (const sql of POST_MIGRATIONS) db.exec(sql);
  db.exec("INSERT INTO cafes (slug, name) VALUES ('c', 'C')");
  db.exec("INSERT INTO orders (id, cafe_id, table_id, table_label, created_at, updated_at, status) VALUES ('O1', 1, 1, 'T1', 'x', 'x', 'new')");
  return db;
}

const envOf = (db) => ({
  DB: {
    prepare: (sql) => {
      const s = { sql, params: [], bind: (...p) => ((s.params = p), s), run: () => ({ meta: { changes: Number(db.prepare(sql).run(...s.params).changes) } }) };
      return s;
    },
  },
});

test("the update applies only while the ticket still has the expected status", () => {
  const db = freshDatabase();
  const env = envOf(db);
  // Someone else moved it to preparing after this request read "new".
  db.exec("UPDATE orders SET status = 'preparing' WHERE id = 'O1'");
  const stale = staffOrderUpdateStatement(env, { cafeId: 1, orderId: "O1", sets: ["status = ?"], params: ["cancelled"], expectedStatus: "new" }).run();
  assert.equal(stale.meta.changes, 0, "nothing written against a status that is no longer true");
  assert.equal(db.prepare("SELECT status FROM orders WHERE id = 'O1'").get().status, "preparing");

  const fresh = staffOrderUpdateStatement(env, { cafeId: 1, orderId: "O1", sets: ["status = ?"], params: ["ready"], expectedStatus: "preparing" }).run();
  assert.equal(fresh.meta.changes, 1);
  assert.equal(db.prepare("SELECT status FROM orders WHERE id = 'O1'").get().status, "ready");
});

/* ------------------------------------------------------------------ HTTP */

const AUTH = process.env.AUTH_HARNESS_URL || "http://127.0.0.1:8790";
let alive = false;
try {
  alive = (await fetch(`${AUTH}/api/health`)).status < 600;
} catch {
  alive = false;
}
const skip = alive ? false : `auth harness not reachable at ${AUTH}`;
const JSON_HEADERS = { "content-type": "application/json" };

async function setup(serviceMode) {
  const cafe = await (await fetch(`${AUTH}/seed`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ serviceMode }) })).json();
  const placed = await (
    await fetch(`${AUTH}/api/cafes/${cafe.slug}/orders`, {
      method: "POST",
      headers: { ...JSON_HEADERS, "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ ...(serviceMode === "tables" ? { tableId: 1 } : {}), paymentMethod: "counter", items: [{ itemId: cafe.itemId, qty: 1 }] }),
    })
  ).json();
  const login = await fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/login`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ password: HARNESS_OWNER_PASSWORD }) });
  const cookie = (login.headers.getSetCookie?.() || [])[0]?.split(";")[0] || "";
  const session = await (await fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/session`, { headers: { cookie } })).json();
  const headers = { ...JSON_HEADERS, cookie, origin: AUTH, "x-csrf-token": session.csrfToken };
  const patch = (body) => fetch(`${AUTH}/api/cafes/${cafe.slug}/admin/orders/${placed.order.id}`, { method: "PATCH", headers, body: JSON.stringify(body) });
  return { cafe, order: placed.order, patch };
}
const clean = (cafe) => fetch(`${AUTH}/clean`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ cafeId: cafe.cafeId }) });

for (const mode of ["tables", "counter"]) {
  test(`${mode}: two staff acting on the same ticket — the second gets 409 and nothing is overwritten`, { skip }, async () => {
    const { cafe, patch } = await setup(mode);
    try {
      // Both boards show "new". One presses Preparing, the other then presses Cancel.
      assert.equal((await patch({ status: "preparing", expectedStatus: "new" })).status, 200);
      const second = await patch({ status: "cancelled", expectedStatus: "new" });
      assert.equal(second.status, 409);
      const body = await second.json();
      assert.equal(body.code, "order_changed");
      assert.equal(body.status, "preparing", "the reply says what it is now");

      // The board refreshed and sees preparing: its next change goes through.
      assert.equal((await patch({ status: "ready", expectedStatus: "preparing" })).status, 200);
      assert.equal((await patch({ status: "bogus", expectedStatus: "ready" })).status, 400);
      assert.equal((await patch({ status: "served", expectedStatus: "weird" })).status, 400);
    } finally {
      await clean(cafe);
    }
  });
}

test("a client that sends no expected status still moves one step at a time", { skip }, async () => {
  const { cafe, patch } = await setup("tables");
  try {
    assert.equal((await patch({ status: "preparing" })).status, 200);
    assert.equal((await patch({ status: "served" })).status, 409, "a skipped step is still refused");
  } finally {
    await clean(cafe);
  }
});

for (const mode of ["tables", "counter"]) {
  test(`${mode}: a served order can't be cancelled, but one that isn't served yet can`, { skip }, async () => {
    const { cafe, patch } = await setup(mode);
    try {
      for (const [status, from] of [["preparing", "new"], ["ready", "preparing"], ["served", "ready"]]) {
        assert.equal((await patch({ status, expectedStatus: from })).status, 200);
      }
      const refused = await patch({ status: "cancelled", expectedStatus: "served" });
      assert.equal(refused.status, 409);
      assert.equal((await refused.json()).code, "served_not_cancellable");
      assert.equal((await patch({ status: "cancelled" })).status, 409, "also without an expected status");

      const other = await setup(mode);
      try {
        assert.equal((await other.patch({ status: "cancelled", expectedStatus: "new" })).status, 200, "new can be cancelled");
      } finally {
        await clean(other.cafe);
      }
    } finally {
      await clean(cafe);
    }
  });
}
