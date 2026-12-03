// Item customisation, against real SQLite built from the production schema: server-side pricing of
// option lines (single, multi, deltas, qty), every refusal (another café's option, another item's
// group, sold out, missing required, too many, tampered price), the stored snapshot, idempotency with
// options, the owner's group rules, "your usual", and the old cart shape in the browser.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA, MIGRATIONS, POST_MIGRATIONS } from "../worker/db.js";
import { claimStatement, lineKey as serverLineKey, normalizeCheckoutBody, orderBatch, orderFingerprint } from "../worker/orders.js";
import {
  cheapestUnitCents,
  priceCheckoutLines,
  priceLine,
  saveGroup,
  setItemGroups,
  setOptionAvailable,
  usualOrder,
  validateGroupForm,
} from "../worker/options.js";
import { addToCart, lineKey as clientLineKey, migrateCart, replaceLine, resolveLines } from "../src/lib/cartLines.js";

function freshDatabase() {
  const db = new DatabaseSync(":memory:");
  for (const sql of SCHEMA) db.exec(sql);
  for (const sql of MIGRATIONS) {
    try {
      db.exec(sql);
    } catch (err) {
      if (!/duplicate column/i.test(String(err && err.message))) throw err;
    }
  }
  for (const sql of POST_MIGRATIONS) db.exec(sql);
  return db;
}

function makeEnv(db) {
  const prepare = (sql) => {
    const statement = {
      sql,
      params: [],
      bind(...params) {
        statement.params = params;
        return statement;
      },
      run() {
        const info = db.prepare(statement.sql).run(...statement.params);
        return { meta: { changes: Number(info.changes || 0) } };
      },
      first() {
        return db.prepare(statement.sql).get(...statement.params) || null;
      },
      all() {
        return { results: db.prepare(statement.sql).all(...statement.params) };
      },
      exec() {
        return /^\s*SELECT/i.test(statement.sql) ? statement.all() : statement.run();
      },
    };
    return statement;
  };
  return {
    DB: {
      prepare,
      batch(statements) {
        db.exec("BEGIN");
        try {
          const results = statements.map((statement) => statement.exec());
          db.exec("COMMIT");
          return results;
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      },
    },
  };
}

// Two cafés. Café A: a Latte (₹140) with Size (Regular / Large +₹40, required, Regular default), Milk
// (Dairy / Oat +₹40, required) and Add-ons (Extra shot +₹30 / Whipped cream +₹20, up to 2); a Chai
// (₹50) with Size only; a Brownie with no options. Café B: its own "Milk" group.
async function setup() {
  const db = freshDatabase();
  const env = makeEnv(db);
  db.exec("INSERT INTO cafes (id, slug, name) VALUES (1, 'a', 'A'), (2, 'b', 'B')");
  db.exec(
    "INSERT INTO menu_items (id, cafe_id, category, name, price_cents, available, sort) VALUES " +
      "(10, 1, 'Coffee', 'Latte', 14000, 1, 1), (11, 1, 'Chai', 'Chai', 5000, 1, 2), (12, 1, 'Cake', 'Brownie', 11000, 1, 3), (20, 2, 'Coffee', 'Flat white', 15000, 1, 1)"
  );
  const form = (body) => {
    const parsed = validateGroupForm(body);
    assert.equal(parsed.error, undefined, parsed.error);
    return parsed;
  };
  const size = (await saveGroup(env, 1, null, form({ name: "Size", type: "single", required: true, options: [{ name: "Regular", isDefault: true }, { name: "Large", priceDeltaCents: 4000 }] }))).id;
  const milk = (await saveGroup(env, 1, null, form({ name: "Milk", type: "single", required: true, options: [{ name: "Dairy", isDefault: true }, { name: "Oat", priceDeltaCents: 4000 }] }))).id;
  const addons = (await saveGroup(env, 1, null, form({ name: "Add-ons", type: "multi", min: 0, max: 2, options: [{ name: "Extra shot", priceDeltaCents: 3000 }, { name: "Whipped cream", priceDeltaCents: 2000 }] }))).id;
  const otherMilk = (await saveGroup(env, 2, null, form({ name: "Milk", type: "single", required: false, options: [{ name: "Soy", priceDeltaCents: 1000 }] }))).id;
  assert.deepEqual(await setItemGroups(env, 1, 10, [size, milk, addons]), { ok: true });
  assert.deepEqual(await setItemGroups(env, 1, 11, [size]), { ok: true });
  assert.deepEqual(await setItemGroups(env, 2, 20, [otherMilk]), { ok: true });
  const opt = (name, cafe = 1) => db.prepare("SELECT id FROM options WHERE name = ? AND cafe_id = ?").get(name, cafe).id;
  const ids = { regular: opt("Regular"), large: opt("Large"), dairy: opt("Dairy"), oat: opt("Oat"), shot: opt("Extra shot"), cream: opt("Whipped cream"), soy: opt("Soy", 2) };
  return { db, env, groups: { size, milk, addons, otherMilk }, ids };
}

const rows = (db) => new Map(db.prepare("SELECT id, name, emoji, price_cents, available, serve_instantly FROM menu_items").all().map((r) => [r.id, r]));

async function price(ctx, items) {
  const normalized = normalizeCheckoutBody({ items, tableId: 1 }, { counter: false });
  assert.equal(normalized.error, undefined);
  return priceCheckoutLines(ctx.env, 1, normalized.lines, rows(ctx.db));
}

test("prices single and multi choices with their deltas, times the quantity", async () => {
  const ctx = await setup();
  const { ids } = ctx;
  const { priced } = await price(ctx, [
    { itemId: 10, optionIds: [ids.large, ids.oat, ids.shot, ids.cream], qty: 2 },
    { itemId: 10, optionIds: [ids.regular, ids.dairy], qty: 1 },
    { itemId: 12, qty: 3 },
  ]);
  assert.deepEqual(
    priced.map((l) => [l.itemId, l.unitCents, l.qty]),
    [
      [10, 14000 + 4000 + 4000 + 3000 + 2000, 2],
      [10, 14000, 1],
      [12, 11000, 3],
    ]
  );
  assert.equal(priced.reduce((sum, l) => sum + l.unitCents * l.qty, 0), 27000 * 2 + 14000 + 33000);
});

test("refuses an option from another café, another item's group, or one that doesn't exist", async () => {
  const ctx = await setup();
  const { ids } = ctx;
  for (const optionIds of [
    [ids.regular, ids.dairy, ids.soy], // café B's option on café A's latte
    [ids.large, ids.oat], // Milk belongs to the latte, not the chai (below)
    [ids.regular, ids.dairy, 99999],
  ]) {
    const itemId = optionIds.includes(ids.oat) && optionIds.length === 2 ? 11 : 10;
    const result = await price(ctx, [{ itemId, optionIds, qty: 1 }]);
    assert.match(result.error, /isn't on the menu any more/, JSON.stringify(optionIds));
  }
});

test("refuses a sold-out option, a missing required group and too many in a multi group", async () => {
  const ctx = await setup();
  const { ids, env } = ctx;
  assert.equal(await setOptionAvailable(env, 1, ids.oat, false), true);
  assert.match((await price(ctx, [{ itemId: 10, optionIds: [ids.regular, ids.oat], qty: 1 }])).error, /Oat is sold out/);
  assert.match((await price(ctx, [{ itemId: 10, optionIds: [ids.dairy], qty: 1 }])).error, /Choose a size for Latte/);
  assert.match((await price(ctx, [{ itemId: 10, optionIds: [ids.regular, ids.large, ids.dairy], qty: 1 }])).error, /at most 1 size/);
  // Plain checkout of an item that has required groups (an old client) is refused, not under-priced.
  assert.match((await price(ctx, [{ itemId: 10, qty: 1 }])).error, /Choose a size/);
  // Too many in a multi group: tighten the add-ons to one and send two.
  const one = validateGroupForm({ name: "Add-ons", type: "multi", min: 0, max: 1, options: [{ name: "Extra shot", priceDeltaCents: 3000 }, { name: "Whipped cream", priceDeltaCents: 2000 }] });
  one.options[0].id = ids.shot;
  one.options[1].id = ids.cream;
  await saveGroup(env, 1, ctx.groups.addons, one);
  assert.match((await price(ctx, [{ itemId: 10, optionIds: [ids.regular, ids.dairy, ids.shot, ids.cream], qty: 1 }])).error, /at most 1 add-ons/);
});

test("a price sent by the browser is ignored: the line is priced from the database", async () => {
  const ctx = await setup();
  const { ids } = ctx;
  const { priced } = await price(ctx, [{ itemId: 10, optionIds: [ids.large, ids.dairy], qty: 1, priceCents: 1, unitCents: 1, priceDeltaCents: -14000 }]);
  assert.equal(priced[0].unitCents, 18000);
});

test("the order stores each line's options as they were, with its line key", async () => {
  const ctx = await setup();
  const { db, env, ids } = ctx;
  const { priced } = await price(ctx, [{ itemId: 10, optionIds: [ids.oat, ids.large, ids.shot], qty: 2 }, { itemId: 12, qty: 1 }]);
  const now = "2026-12-03T10:00:00.000Z";
  env.DB.batch([claimStatement(env, { cafeId: 1, key: "k1", fingerprint: "fp", lease: "L", now })]);
  env.DB.batch(
    orderBatch(env, {
      id: "ORD1",
      cafeId: 1,
      counter: true,
      note: "",
      totalCents: 1,
      paymentMethod: "counter",
      key: "k1",
      fingerprint: "fp",
      lease: "L",
      now,
      items: priced.map((line) => ({
        menuItemId: line.itemId,
        name: line.itemId === 10 ? "Latte" : "Brownie",
        emoji: "",
        priceCents: line.unitCents,
        qty: line.qty,
        note: "",
        options: line.snapshot,
        lineKey: line.snapshot.length ? line.key : null,
      })),
    })
  );
  const stored = db.prepare("SELECT price_cents, qty, options, line_key FROM order_items WHERE order_id = 'ORD1' ORDER BY id").all();
  assert.equal(stored[0].price_cents, 14000 + 4000 + 4000 + 3000);
  assert.equal(stored[0].line_key, `10:${[ids.large, ids.oat, ids.shot].sort((a, b) => a - b).join(".")}`);
  assert.deepEqual(
    JSON.parse(stored[0].options).map((o) => [o.group, o.name, o.priceDeltaCents, o.isDefault]),
    [
      ["Size", "Large", 4000, false],
      ["Milk", "Oat", 4000, false],
      ["Add-ons", "Extra shot", 3000, false],
    ]
  );
  assert.equal(stored[1].options, null, "a plain line stores no snapshot");
  assert.equal(stored[1].line_key, null);
  // A later menu edit never changes the stored order.
  db.exec("UPDATE options SET name = 'Oat milk', price_delta_cents = 9900 WHERE cafe_id = 1 AND name = 'Oat'");
  assert.match(db.prepare("SELECT options FROM order_items WHERE order_id = 'ORD1' ORDER BY id").get().options, /"Oat"/);
});

test("idempotency holds with options: same choices, same fingerprint; different choices, different", async () => {
  const base = { cafeId: 1, counter: false, tableId: 3, note: "", paymentMethod: "counter" };
  const fp = async (items) => {
    const normalized = normalizeCheckoutBody({ items, tableId: 3 }, { counter: false });
    return orderFingerprint({ ...base, lines: normalized.lines });
  };
  const a = await fp([{ itemId: 10, optionIds: [3, 1, 5], qty: 1 }, { itemId: 12, qty: 2 }]);
  const b = await fp([{ itemId: 12, qty: 2 }, { itemId: 10, optionIds: [5, 3, 1], qty: 1 }]);
  assert.equal(a, b, "line order and option order don't matter");
  assert.notEqual(a, await fp([{ itemId: 10, optionIds: [3, 1, 6], qty: 1 }, { itemId: 12, qty: 2 }]));
  // The same item twice with the same options is one line; with different options it is two.
  assert.equal(await fp([{ itemId: 10, optionIds: [1], qty: 1 }, { itemId: 10, optionIds: [1], qty: 1 }]), await fp([{ itemId: 10, optionIds: [1], qty: 2 }]));
  assert.notEqual(await fp([{ itemId: 10, optionIds: [1], qty: 1 }, { itemId: 10, optionIds: [2], qty: 1 }]), await fp([{ itemId: 10, optionIds: [1], qty: 2 }]));
  // A cart of plain items hashes exactly as it did before options existed (older pending checkouts).
  const plain = normalizeCheckoutBody({ items: [{ itemId: 12, qty: 2, note: "warm" }, { itemId: 11, qty: 1 }], tableId: 3 }, { counter: false });
  assert.equal(
    await orderFingerprint({ ...base, lines: plain.lines }),
    await orderFingerprint({ ...base, wanted: new Map([[11, 1], [12, 2]]), notes: new Map([[12, "warm"]]) })
  );
});

test("a checkout's option list is checked for shape before anything else", () => {
  const bad = (optionIds) => normalizeCheckoutBody({ items: [{ itemId: 10, qty: 1, optionIds }], tableId: 1 }, { counter: false }).error;
  assert.equal(bad("1,2"), "item");
  assert.equal(bad([1, "x"]), "item");
  assert.equal(bad([0]), "item");
  assert.equal(bad(Array.from({ length: 31 }, (_, i) => i + 1)), "item");
  assert.equal(bad([2, 1, 2]), undefined, "duplicates collapse");
});

test("the browser and the server agree on line keys", () => {
  for (const [itemId, ids] of [[12, []], [10, [3, 1, 2]], [10, [2, 2, 1]], [7, undefined]]) {
    assert.equal(clientLineKey(itemId, ids), serverLineKey(itemId, ids));
  }
  assert.equal(clientLineKey(12, []), "12", "a plain item's key is its id, as the old cart used");
});

test("owner rules: one default for single choice, max ≥ min, and no item below ₹0", async () => {
  assert.match(validateGroupForm({ name: "Size", type: "single", options: [{ name: "S", isDefault: true }, { name: "L", isDefault: true }] }).error, /one default/);
  assert.match(validateGroupForm({ name: "Add-ons", type: "multi", min: 2, max: 1, options: [{ name: "a" }, { name: "b" }] }).error, /at least min/);
  assert.match(validateGroupForm({ name: "", options: [{ name: "a" }] }).error, /name/);
  assert.match(validateGroupForm({ name: "Size", options: [] }).error, /at least one option/);
  assert.equal(validateGroupForm({ name: "Size", type: "single", required: true, options: [{ name: "S" }, { name: "L" }] }).group.min, 1);
  assert.equal(cheapestUnitCents(5000, [{ min: 1, max: 1, options: [{ priceDeltaCents: -2000 }, { priceDeltaCents: 0 }] }]), 3000);

  const ctx = await setup();
  const discount = validateGroupForm({ name: "Promo", type: "multi", min: 0, max: 1, options: [{ name: "Staff", priceDeltaCents: -6000 }] });
  const made = await saveGroup(ctx.env, 1, null, discount);
  const result = await setItemGroups(ctx.env, 1, 11, [ctx.groups.size, made.id]);
  assert.match(result.error, /Chai cost less than ₹0/);
  // Another café's group can't be attached.
  assert.match((await setItemGroups(ctx.env, 1, 10, [ctx.groups.otherMilk])).error, /isn't on your menu/);
  // And another café's option can't be switched off.
  assert.equal(await setOptionAvailable(ctx.env, 1, ctx.ids.soy, false), false);
});

test("your usual: the most ordered item-and-options combination from paid orders", async () => {
  const ctx = await setup();
  const { db, env, ids } = ctx;
  db.exec("INSERT INTO customers (id, cafe_id, phone, created_at) VALUES (1, 1, '9876543210', 'x')");
  const combo = `10:${[ids.large, ids.oat].sort((a, b) => a - b).join(".")}`;
  const order = (id, paid, lines) => {
    db.prepare("INSERT INTO orders (id, cafe_id, table_id, table_label, status, total_cents, payment_status, paid_at, created_at, updated_at) VALUES (?, 1, 0, 'Counter', 'served', 1, ?, ?, ?, ?)").run(id, paid ? "counter" : "unpaid", paid ? "x" : null, `2026-12-0${id.slice(1)}`, "x");
    db.prepare("INSERT INTO order_customer (order_id, cafe_id, customer_id, created_at) VALUES (?, 1, 1, 'x')").run(id);
    for (const [itemId, key] of lines) db.prepare("INSERT INTO order_items (order_id, menu_item_id, name, price_cents, qty, line_key) VALUES (?, ?, 'x', 100, 1, ?)").run(id, itemId, key);
  };
  order("O1", true, [[10, combo]]);
  order("O2", true, [[10, combo], [12, null]]);
  order("O3", true, [[10, combo]]);
  order("O4", true, [[12, null]]);
  order("O5", false, [[12, null]]);
  order("O6", false, [[12, null]]); // unpaid: these two don't count
  assert.deepEqual(await usualOrder(env, 1, 1), { itemId: 10, optionIds: [ids.large, ids.oat].sort((a, b) => a - b) });
  assert.equal(await usualOrder(env, 2, 1), null, "never another café's orders");
});

test("an old saved cart reads as lines and never crashes", () => {
  assert.deepEqual(migrateCart({ 12: 2, 10: 1 }), { 10: { itemId: 10, optionIds: null, qty: 1 }, 12: { itemId: 12, optionIds: null, qty: 2 } });
  for (const junk of [null, undefined, "x", 3, [], { a: "b" }, { 12: -1 }, { 12: { itemId: "x" } }, { 5: { itemId: 5, qty: 1, optionIds: "1,2" } }]) {
    assert.doesNotThrow(() => migrateCart(junk));
  }
  assert.deepEqual(migrateCart({ 5: { itemId: 5, qty: 1, optionIds: "1,2" } }), { 5: { itemId: 5, optionIds: null, qty: 1 } });

  // Defaults fill in once the menu is known, and the same choice merges into one line.
  const groups = new Map([[1, { id: 1, name: "Size", type: "single", min: 1, max: 1, options: [{ id: 7, name: "Regular", priceDeltaCents: 0, isDefault: true, available: true }, { id: 8, name: "Large", priceDeltaCents: 4000, isDefault: false, available: true }] }]]);
  const items = new Map([[10, { id: 10, name: "Latte", priceCents: 14000, available: true, groupIds: [1] }]]);
  const [line] = resolveLines(migrateCart({ 10: 1 }), items, groups);
  assert.deepEqual([line.optionIds, line.unitCents, line.problem], [[7], 14000, null]);
  let cart = addToCart({}, 10, [8], 1);
  cart = addToCart(cart, 10, [8], 2);
  cart = addToCart(cart, 10, [7], 1);
  assert.deepEqual(Object.fromEntries(Object.entries(cart).map(([k, v]) => [k, v.qty])), { "10:8": 3, "10:7": 1 });
  // Editing a line so it matches another merges them.
  cart = replaceLine(cart, "10:7", 10, [8], 1);
  assert.deepEqual(Object.fromEntries(Object.entries(cart).map(([k, v]) => [k, v.qty])), { "10:8": 4 });
});
