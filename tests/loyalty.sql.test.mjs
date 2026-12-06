// Stamp-card loyalty and win-back offers, against real SQLite built from the production schema:
// earning (paid only, idempotent, a refund takes stamps back), reward eligibility and deduction, the
// abuse limits, win-back selection, and single-use codes.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA, MIGRATIONS, POST_MIGRATIONS } from "../worker/db.js";
import {
  buildWinbackList,
  checkoutLoyaltyStatements,
  codeRefusal,
  deleteCustomer,
  ensureCustomer,
  isLoyaltyGuardFailure,
  loyaltyCard,
  markWinbackSent,
  newWinbackCode,
  orderLoyalty,
  parseLoyaltyForm,
  planConsume,
  prepareCheckoutLoyalty,
  rewardRefusal,
  saveLoyaltySettings,
  selectWinback,
  stampBalance,
  stampsForOrder,
  syncOrderLoyalty,
  winbackMessage,
  winbackStats,
  loyaltySettings,
} from "../worker/loyalty.js";
import { normalizeCheckoutBody, orderFingerprint } from "../worker/orders.js";

const PHONE = "9876543210";
const NOW = "2026-12-03T06:00:00.000Z"; // 11:30 IST
const TZ = 330;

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
  db.exec("INSERT INTO cafes (slug, name, service_mode, tz_offset_min) VALUES ('one', 'Café One', 'counter', 330)");
  db.exec("INSERT INTO cafes (slug, name, service_mode, tz_offset_min) VALUES ('two', 'Café Two', 'counter', 330)");
  db.exec("INSERT INTO menu_items (id, cafe_id, category, name, price_cents, emoji, sort) VALUES (1, 1, 'Coffee', 'Cappuccino', 13000, '☕', 1)");
  db.exec("INSERT INTO menu_items (id, cafe_id, category, name, price_cents, emoji, sort) VALUES (2, 1, 'Snacks', 'Fries', 9000, '🍟', 2)");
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

async function setup(settings = {}) {
  const db = freshDatabase();
  const env = makeEnv(db);
  const form = {
    enabled: true,
    stampsNeeded: 3,
    rewardType: "item",
    rewardItemId: 1,
    rewardAmountRupees: 50,
    expiryMonths: 12,
    winbackEnabled: true,
    winbackDays: 30,
    winbackAmountRupees: 30,
    winbackCooldownDays: 60,
    ...settings,
  };
  const parsed = parseLoyaltyForm(form);
  assert.ifError(parsed.error);
  await saveLoyaltySettings(env, 1, parsed.values, NOW);
  return { db, env };
}

let orderSeq = 0;
// An order for café 1, linked to the member, with the given lines and loyalty part, as checkout writes it.
async function placeOrder(env, db, { customerId, lines = [[1, 1]], reward = null, codeId = null, optIn = false, createdAt = NOW, businessDate = "2026-12-03", cafeId = 1 }) {
  orderSeq += 1;
  const id = `O${orderSeq}`;
  db.prepare(
    "INSERT INTO orders (id, cafe_id, table_id, table_label, status, total_cents, payment_method, payment_status, business_date, idempotency_key, fingerprint, created_at, updated_at) " +
      "VALUES (?, ?, 0, 'Counter', 'new', 0, 'counter', 'unpaid', ?, ?, 'fp', ?, ?)"
  ).run(id, cafeId, businessDate, `k${id}`, createdAt, createdAt);
  for (const [menuItemId, qty, price] of lines) {
    const item = db.prepare("SELECT name, price_cents FROM menu_items WHERE id = ?").get(menuItemId);
    db.prepare("INSERT INTO order_items (order_id, menu_item_id, name, price_cents, qty) VALUES (?, ?, ?, ?, ?)").run(
      id,
      menuItemId,
      item ? item.name : "Line",
      price === undefined ? item.price_cents : price,
      qty
    );
  }
  env.DB.batch(
    checkoutLoyaltyStatements(env, { orderId: id, cafeId, key: `k${id}`, fingerprint: "fp", now: createdAt, businessDate, customerId, reward, codeId, optIn })
  );
  return id;
}

function pay(db, id, at = NOW) {
  db.prepare("UPDATE orders SET payment_status = 'counter', paid_at = ? WHERE id = ?").run(at, id);
}

/* ------------------------------------------------------------- earning */

test("stamps arrive only when the order is paid, once, and a refund takes them back", async () => {
  const { db, env } = await setup();
  const member = await ensureCustomer(env, 1, PHONE, NOW);
  const order = await placeOrder(env, db, { customerId: member });

  await syncOrderLoyalty(env, 1, order, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 0, "unpaid: no stamp");

  pay(db, order);
  await syncOrderLoyalty(env, 1, order, NOW);
  await syncOrderLoyalty(env, 1, order, NOW); // a second confirmation
  assert.equal(await stampBalance(env, 1, member, NOW), 1, "paid: one stamp, once");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM stamp_events WHERE order_id = ?").get(order).n, 1);

  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(order);
  await syncOrderLoyalty(env, 1, order, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 0, "cancelled after paying: stamp removed");

  const other = await placeOrder(env, db, { customerId: member });
  pay(db, other);
  await syncOrderLoyalty(env, 1, other, NOW);
  db.prepare("UPDATE orders SET payment_status = 'unpaid', paid_at = NULL WHERE id = ?").run(other);
  await syncOrderLoyalty(env, 1, other, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 0, "staff un-paying is a refund too");
  pay(db, other);
  await syncOrderLoyalty(env, 1, other, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 1, "paid again: the stamp comes back");
});

test("per order or per item, only earning categories, and stamps expire", async () => {
  const settings = loyaltySettings({ enabled: 1, categories: '["Coffee"]', per_item: 1 });
  const lines = [
    { qty: 2, priceCents: 13000, category: "Coffee" },
    { qty: 3, priceCents: 9000, category: "Snacks" },
    { qty: 1, priceCents: 0, category: "Coffee" }, // a free reward line
  ];
  assert.equal(stampsForOrder(settings, lines), 2);
  assert.equal(stampsForOrder({ ...settings, perItem: false }, lines), 1);
  assert.equal(stampsForOrder({ ...settings, categories: [] , perItem: true }, lines), 5);
  assert.equal(stampsForOrder(settings, [{ qty: 1, priceCents: 9000, category: "Snacks" }]), 0);

  const { db, env } = await setup({ expiryMonths: 1 });
  const member = await ensureCustomer(env, 1, PHONE, NOW);
  const order = await placeOrder(env, db, { customerId: member });
  pay(db, order);
  await syncOrderLoyalty(env, 1, order, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 1);
  assert.equal(await stampBalance(env, 1, member, "2027-01-04T00:00:00.000Z"), 0, "expired after a month");
});

test("a phone in another café is a different member", async () => {
  const { db, env } = await setup();
  const here = await ensureCustomer(env, 1, PHONE, NOW);
  const there = await ensureCustomer(env, 2, PHONE, NOW);
  assert.notEqual(here, there);
  const order = await placeOrder(env, db, { customerId: here });
  pay(db, order);
  await syncOrderLoyalty(env, 1, order, NOW);
  const card = await loyaltyCard(env, 2, PHONE, { now: NOW, tzOffsetMin: TZ });
  assert.equal(card.enabled, false, "café two has no programme, and sees nothing of café one");
  const mine = await loyaltyCard(env, 1, PHONE, { now: NOW, tzOffsetMin: TZ });
  assert.equal(mine.stamps, 1);
  assert.equal(JSON.stringify(mine).includes(PHONE), false, "the card never carries the number");
});

/* -------------------------------------------------------------- rewards */

async function memberWithStamps(env, db, n, at = "2026-12-01T06:00:00.000Z") {
  const member = await ensureCustomer(env, 1, PHONE, at);
  for (let i = 0; i < n; i += 1) {
    const order = await placeOrder(env, db, { customerId: member, createdAt: at, businessDate: "2026-12-01" });
    pay(db, order, at);
    await syncOrderLoyalty(env, 1, order, at);
  }
  return member;
}

test("a full card gives the free item at ₹0, spends the stamps once paid, and a refund gives them back", async () => {
  const { db, env } = await setup();
  const member = await memberWithStamps(env, db, 3);
  const card = await loyaltyCard(env, 1, PHONE, { now: NOW, tzOffsetMin: TZ });
  assert.equal(card.canRedeem, true);
  assert.equal(card.reward.label, "free Cappuccino");

  const prepared = await prepareCheckoutLoyalty(env, 1, { phone: PHONE, reward: true }, { subtotalCents: 9000, now: NOW, tzOffsetMin: TZ });
  assert.ifError(prepared.error);
  assert.deepEqual(
    prepared.lines.map((l) => [l.menuItemId, l.priceCents, l.qty, l.name]),
    [[1, 0, 1, "Cappuccino (loyalty reward)"]]
  );

  const order = await placeOrder(env, db, { customerId: member, lines: [[2, 1], [1, 1, 0]], reward: "item" });
  await syncOrderLoyalty(env, 1, order, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 3, "not spent until paid");

  pay(db, order);
  await syncOrderLoyalty(env, 1, order, NOW);
  await syncOrderLoyalty(env, 1, order, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 1, "3 spent, then this order's own stamp");
  const shown = await orderLoyalty(env, 1, order, NOW);
  assert.deepEqual([shown.earned, shown.stamps, shown.needed, shown.rewardUsed], [1, 1, 3, true]);

  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(order);
  await syncOrderLoyalty(env, 1, order, NOW);
  assert.equal(await stampBalance(env, 1, member, NOW), 3, "refunded: the 3 come back, its own stamp goes");
});

test("₹X off never takes the bill below ₹1", async () => {
  const { env, db } = await setup({ rewardType: "amount", rewardAmountRupees: 50, rewardItemId: null });
  await memberWithStamps(env, db, 3);
  const big = await prepareCheckoutLoyalty(env, 1, { phone: PHONE, reward: true }, { subtotalCents: 13000, now: NOW, tzOffsetMin: TZ });
  assert.equal(big.lines[0].priceCents, -5000);
  const small = await prepareCheckoutLoyalty(env, 1, { phone: PHONE, reward: true }, { subtotalCents: 3000, now: NOW, tzOffsetMin: TZ });
  assert.equal(small.lines[0].priceCents, -2900);
});

test("abuse limits: not enough stamps, not the order that fills the card, one in flight, one a day", async () => {
  const settings = loyaltySettings({ enabled: 1, stamps_needed: 3 });
  assert.equal(rewardRefusal({ settings, balance: 2, recent: [], today: "d" }), "stamps");
  assert.equal(rewardRefusal({ settings, balance: 3, recent: [{ status: "new", paid: false, businessDate: "x" }], today: "d" }), "pending");
  assert.equal(rewardRefusal({ settings, balance: 3, recent: [{ status: "served", paid: true, businessDate: "d" }], today: "d" }), "today");
  assert.equal(rewardRefusal({ settings, balance: 3, recent: [{ status: "cancelled", paid: false, businessDate: "d" }], today: "d" }), null);
  assert.equal(rewardRefusal({ settings: { ...settings, enabled: false }, balance: 9, recent: [], today: "d" }), "off");

  const { db, env } = await setup();
  const member = await memberWithStamps(env, db, 2);
  // Two paid stamps; the cart's own stamp would make three, but it only counts once paid.
  const early = await prepareCheckoutLoyalty(env, 1, { phone: PHONE, reward: true }, { subtotalCents: 13000, now: NOW, tzOffsetMin: TZ });
  assert.match(early.error, /enough stamps/);

  const filler = await placeOrder(env, db, { customerId: member, createdAt: "2026-12-01T06:00:00.000Z", businessDate: "2026-12-01" });
  pay(db, filler, "2026-12-01T06:00:00.000Z");
  await syncOrderLoyalty(env, 1, filler, "2026-12-01T06:00:00.000Z");

  const first = await placeOrder(env, db, { customerId: member, lines: [[2, 1], [1, 1, 0]], reward: "item" });
  const pending = await prepareCheckoutLoyalty(env, 1, { phone: PHONE, reward: true }, { subtotalCents: 9000, now: NOW, tzOffsetMin: TZ });
  assert.match(pending.error, /isn't paid yet/);
  pay(db, first);
  await syncOrderLoyalty(env, 1, first, NOW);

  // Even with three more stamps the same day, a second reward waits for tomorrow.
  for (let i = 0; i < 3; i += 1) {
    const order = await placeOrder(env, db, { customerId: member });
    pay(db, order);
    await syncOrderLoyalty(env, 1, order, NOW);
  }
  assert.ok((await stampBalance(env, 1, member, NOW)) >= 3);
  const again = await prepareCheckoutLoyalty(env, 1, { phone: PHONE, reward: true }, { subtotalCents: 9000, now: NOW, tzOffsetMin: TZ });
  assert.match(again.error, /already used a reward today/);

  // And inside the order's own transaction, so two tabs racing past the check can't both win.
  assert.throws(
    () => placeOrderSync(env, db, member),
    (err) => isLoyaltyGuardFailure(err)
  );
});

function placeOrderSync(env, db, member) {
  db.prepare(
    "INSERT INTO orders (id, cafe_id, table_id, table_label, status, total_cents, payment_method, payment_status, business_date, idempotency_key, fingerprint, created_at, updated_at) " +
      "VALUES ('RACE', 1, 0, 'Counter', 'new', 0, 'counter', 'unpaid', '2026-12-03', 'kRACE', 'fp', ?, ?)"
  ).run(NOW, NOW);
  try {
    return env.DB.batch(
      checkoutLoyaltyStatements(env, { orderId: "RACE", cafeId: 1, key: "kRACE", fingerprint: "fp", now: NOW, businessDate: "2026-12-03", customerId: member, reward: "item" })
    );
  } finally {
    db.prepare("DELETE FROM orders WHERE id = 'RACE'").run();
  }
}

test("FIFO: a reward spends the oldest stamps first", () => {
  assert.deepEqual(planConsume([{ id: 1, remaining: 2 }, { id: 2, remaining: 5 }], 3), [[1, 2], [2, 1]]);
  assert.deepEqual(planConsume([{ id: 1, remaining: 0 }, { id: 2, remaining: 1 }], 3), [[2, 1]]);
});

/* ------------------------------------------------------------- win-back */

test("win-back selection: opted in, two visits, inactive N days, outside the cooldown", () => {
  const now = NOW;
  const daysAgo = (n) => new Date(Date.parse(now) - n * 86_400_000).toISOString();
  const rows = [
    { customerId: 1, optIn: 1, visits: 3, lastVisit: daysAgo(40), lastWinbackAt: null }, // yes
    { customerId: 2, optIn: 0, visits: 3, lastVisit: daysAgo(40), lastWinbackAt: null }, // no consent
    { customerId: 3, optIn: 1, visits: 1, lastVisit: daysAgo(40), lastWinbackAt: null }, // one visit
    { customerId: 4, optIn: 1, visits: 5, lastVisit: daysAgo(10), lastWinbackAt: null }, // still active
    { customerId: 5, optIn: 1, visits: 5, lastVisit: daysAgo(90), lastWinbackAt: daysAgo(20) }, // cooldown
    { customerId: 6, optIn: 1, visits: 2, lastVisit: daysAgo(90), lastWinbackAt: daysAgo(61) }, // cooldown over
  ];
  assert.deepEqual(selectWinback(rows, { now, days: 30, cooldownDays: 60 }).map((r) => r.customerId), [1, 6]);
});

test("the win-back list, its WhatsApp text, and a code that works once only", async () => {
  const { db, env } = await setup();
  const old = "2026-10-20T06:00:00.000Z"; // 44 days before NOW
  const member = await ensureCustomer(env, 1, PHONE, old);
  db.prepare("UPDATE customers SET opt_in = 1, opt_in_at = ? WHERE id = ?").run(old, member);
  const quiet = await ensureCustomer(env, 1, "9123456780", old); // never opted in
  for (const who of [member, member, quiet, quiet]) {
    const order = await placeOrder(env, db, { customerId: who, createdAt: old, businessDate: "2026-10-20" });
    pay(db, order, old);
  }

  const cafe = { id: 1, name: "Café One" };
  const { rows } = await buildWinbackList(env, cafe, NOW);
  assert.equal(rows.length, 1, "only the opted-in member");
  const row = rows[0];
  assert.equal(row.phone, "98xxxxxx10");
  assert.equal(row.favourite, "Cappuccino");
  assert.match(row.code, /^CQ-[2-9A-HJ-NP-Z]{4}$/);
  const url = new URL(row.waLink);
  assert.equal(url.origin + url.pathname, `https://wa.me/91${PHONE}`);
  const text = url.searchParams.get("text");
  assert.match(text, /Café One/);
  assert.match(text, /₹30 off/);
  assert.match(text, /Cappuccino/);
  assert.match(text, /Reply STOP to opt out\./);
  assert.ok(text.includes(row.code));

  // Rebuilding keeps the same code; an unsent code can't be used yet.
  assert.equal((await buildWinbackList(env, cafe, NOW)).rows[0].code, row.code);
  const raw = row.code.replace("-", "");
  assert.equal(codeRefusal(db.prepare("SELECT * FROM winback_codes WHERE code = ?").get(raw), NOW), "unknown");

  assert.deepEqual(await markWinbackSent(env, 1, row.codeId, NOW), { ok: true });
  assert.equal((await buildWinbackList(env, cafe, NOW)).rows.length, 0, "messaged today: off the list for the cooldown");

  const prepared = await prepareCheckoutLoyalty(env, 1, { code: raw }, { subtotalCents: 13000, now: NOW, tzOffsetMin: TZ });
  assert.ifError(prepared.error);
  assert.equal(prepared.lines[0].priceCents, -3000);
  const used = await placeOrder(env, db, { customerId: null, codeId: prepared.codeId });
  const second = await prepareCheckoutLoyalty(env, 1, { code: raw }, { subtotalCents: 13000, now: NOW, tzOffsetMin: TZ });
  assert.match(second.error, /already been used/);
  // A second order racing past the check is refused by its own transaction.
  await assert.rejects(placeOrder(env, db, { customerId: null, codeId: prepared.codeId }), (err) => isLoyaltyGuardFailure(err));

  pay(db, used);
  assert.deepEqual(await winbackStats(env, 1, NOW), { sent: 1, cameBack: 1, rate: 100 });

  // A cancelled order gives the code back.
  db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(used);
  await syncOrderLoyalty(env, 1, used, NOW);
  assert.equal(codeRefusal(db.prepare("SELECT * FROM winback_codes WHERE code = ?").get(raw), NOW), null);
  assert.equal(codeRefusal(db.prepare("SELECT * FROM winback_codes WHERE code = ?").get(raw), "2026-12-30T00:00:00.000Z"), "expired");
});

test("codes, messages and checkout fields", async () => {
  assert.equal(newWinbackCode(() => new Uint8Array([0, 1, 2, 3])), "CQ2345");
  assert.equal(
    winbackMessage({ cafeName: "Brew", text: "We miss you! Show this message for ₹{amount} off your next order", amountCents: 3000, favourite: null, code: "CQ2345" }),
    "Hi from Brew! We miss you! Show this message for ₹30 off your next order. Code: CQ-2345 (valid 14 days). Reply STOP to opt out."
  );

  const base = { items: [{ itemId: 1, qty: 1 }], paymentMethod: "counter" };
  assert.equal(normalizeCheckoutBody(base, { counter: true }).loyalty, null);
  assert.deepEqual(normalizeCheckoutBody({ ...base, loyaltyPhone: "+91 98765-43210", loyaltyReward: true, offersOptIn: true }, { counter: true }).loyalty, {
    phone: PHONE,
    reward: true,
    optIn: true,
  });
  assert.equal(normalizeCheckoutBody({ ...base, loyaltyReward: true }, { counter: true }).error, "loyalty", "a reward needs a number");
  assert.equal(normalizeCheckoutBody({ ...base, loyaltyPhone: "12345" }, { counter: true }).error, "loyalty");
  assert.equal(
    normalizeCheckoutBody({ ...base, loyaltyPhone: PHONE, loyaltyReward: true, offerCode: "CQ-2345" }, { counter: true }).error,
    "loyalty",
    "one discount per order"
  );

  // A checkout without loyalty hashes exactly as before.
  const plain = normalizeCheckoutBody(base, { counter: true });
  const args = { cafeId: 1, counter: true, tableId: null, note: "", paymentMethod: "counter", wanted: plain.wanted };
  assert.equal(await orderFingerprint({ ...args, loyalty: plain.loyalty }), await orderFingerprint(args));
  assert.notEqual(await orderFingerprint({ ...args, loyalty: { phone: PHONE } }), await orderFingerprint(args));
});

test("a deletion request removes the number, its stamps and offers, but keeps the café's orders", async () => {
  const { db, env } = await setup();
  const member = await ensureCustomer(env, 1, PHONE, NOW);
  const order = await placeOrder(env, db, { customerId: member });
  pay(db, order);
  await syncOrderLoyalty(env, 1, order, NOW);
  assert.equal(await deleteCustomer(env, 2, member), false, "another café can't delete it");
  assert.equal(await deleteCustomer(env, 1, member), true);
  for (const table of ["customers", "order_customer", "stamp_events", "winback_codes"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM orders WHERE id = ?").get(order).n, 1);
});

// Security audit F1, F6, F8: a typed number is not proof of owning it.
test("a number alone can't spend its offer, re-consent after an opt-out, or read its consent and offers", async () => {
  const { db, env } = await setup();
  const old = "2026-10-20T06:00:00.000Z";
  const member = await ensureCustomer(env, 1, PHONE, old);
  db.prepare("UPDATE customers SET opt_in = 1, opt_in_at = ? WHERE id = ?").run(old, member);
  for (let i = 0; i < 2; i += 1) pay(db, await placeOrder(env, db, { customerId: member, createdAt: old, businessDate: "2026-10-20" }), old);
  const { rows } = await buildWinbackList(env, { id: 1, name: "Café One" }, NOW);
  await markWinbackSent(env, 1, rows[0].codeId, NOW);

  // F1: the offer on file is not applied without its code, even if a client sends offer: true.
  const prepared = await prepareCheckoutLoyalty(env, 1, { phone: PHONE, offer: true }, { subtotalCents: 13000, now: NOW, tzOffsetMin: TZ });
  assert.ifError(prepared.error);
  assert.deepEqual(prepared.lines, []);
  assert.equal(prepared.codeId, null);

  // F8: the stamp card shows neither the consent nor the offer to whoever typed the number.
  const card = await loyaltyCard(env, 1, PHONE, { now: NOW, tzOffsetMin: TZ });
  assert.equal("offer" in card, false);
  assert.equal("optedIn" in card, false);

  // F6: after an opt-out, ticking the box at checkout does not opt the number back in.
  db.prepare("UPDATE customers SET opt_in = 0, opt_out_at = ? WHERE id = ?").run(NOW, member);
  await placeOrder(env, db, { customerId: member, optIn: true });
  const after = db.prepare("SELECT opt_in, opt_out_at FROM customers WHERE id = ?").get(member);
  assert.equal(after.opt_in, 0);
  assert.equal(after.opt_out_at, NOW);
  // A number that never opted out still can.
  const fresh = await ensureCustomer(env, 1, "9123456780", NOW);
  await placeOrder(env, db, { customerId: fresh, optIn: true });
  assert.equal(db.prepare("SELECT opt_in FROM customers WHERE id = ?").get(fresh).opt_in, 1);
});
