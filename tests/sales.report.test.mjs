// The owner's sales report, run on the production SQL against real SQLite: what counts as a sale, the
// café-time-zone day/month/year boundaries, café isolation, the chart buckets, top sellers, CSV escaping,
// input validation, index use, and the size of a busy year.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA, MIGRATIONS, POST_MIGRATIONS } from "../worker/db.js";
import { csvCell, salesCsv, salesCsvStatements, salesRange, salesReport, salesStatements } from "../worker/sales.js";

const IST = 330;

function freshDb() {
  const db = new DatabaseSync(":memory:");
  for (const sql of SCHEMA) db.exec(sql);
  for (const sql of MIGRATIONS) {
    try {
      db.exec(sql);
    } catch (err) {
      if (!/duplicate column name/i.test(String(err.message))) throw err;
    }
  }
  for (const sql of POST_MIGRATIONS) db.exec(sql);
  db.prepare("INSERT INTO cafes (id, slug, name) VALUES (1, 'ours', 'Ours'), (2, 'theirs', 'Theirs')").run();
  return db;
}

// D1-shaped: prepare/bind/all and batch, over node:sqlite.
function env(db) {
  const statement = (sql, params = []) => ({
    sql,
    params,
    bind: (...values) => statement(sql, values),
    all: async () => ({ results: db.prepare(sql).all(...params) }),
  });
  return { DB: { prepare: (sql) => statement(sql), batch: async (list) => list.map((s) => ({ results: db.prepare(s.sql).all(...s.params) })) } };
}

let seq = 0;
// An order as the app stores it: business_date in the café's day, created_at in UTC.
function order(db, { cafe = 1, date, at, total, pay = "confirmed", status = "served", paidAt = "x", items = [["Masala Chai", 1, total]] }) {
  seq += 1;
  const id = `O${seq}`;
  db.prepare(
    "INSERT INTO orders (id, cafe_id, table_id, table_label, status, total_cents, payment_method, payment_status, paid_at, queue_no, business_date, created_at, updated_at) " +
      "VALUES (?, ?, 0, 'Counter', ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(id, cafe, status, total, pay === "confirmed" ? "razorpay" : "counter", pay, pay === "confirmed" || pay === "counter" ? paidAt : null, seq, date, at, at);
  for (const [name, qty, price] of items) {
    db.prepare("INSERT INTO order_items (order_id, name, price_cents, qty) VALUES (?, ?, ?, ?)").run(id, name, price, qty);
  }
  return id;
}

// The CSV exactly as the endpoint sends it, split into lines (header first, BOM removed).
async function csvLines(db, period, date, cafe = 1) {
  const range = salesRange(period, date, IST);
  const csv = salesCsv(await env(db).DB.batch(salesCsvStatements(env(db), cafe, range, IST)));
  assert.ok(csv.startsWith("\uFEFF"), "UTF-8 byte-order mark for Excel");
  return csv.slice(1).replace(/\r\n$/, "").split("\r\n");
}

async function report(db, period, date, cafe = 1, nowMs) {
  const range = salesRange(period, date, IST, nowMs);
  assert.ok(!range.error, range.error);
  return salesReport(range, await env(db).DB.batch(salesStatements(env(db), cafe, range, IST)));
}

test("sales are paid orders only; unpaid is its own number and cancelled never counts", async () => {
  const db = freshDb();
  const d = "2026-12-02";
  const at = "2026-12-02T06:00:00.000Z";
  order(db, { date: d, at, total: 10000, pay: "confirmed" });
  order(db, { date: d, at, total: 5000, pay: "counter" });
  order(db, { date: d, at, total: 2000, pay: "counter", paidAt: null }); // a guest's choice, never paid
  order(db, { date: d, at, total: 3000, pay: "unpaid", status: "new" });
  order(db, { date: d, at, total: 4000, pay: "failed", status: "new" });
  order(db, { date: d, at, total: 7000, pay: "confirmed", status: "cancelled" });
  order(db, { date: d, at, total: 9000, pay: "unpaid", status: "cancelled" });

  const r = await report(db, "day", d);
  assert.equal(r.salesCents, 15000, "confirmed + counter-paid only");
  assert.equal(r.orders, 2);
  assert.equal(r.averageCents, 7500);
  assert.equal(r.onlineCents, 10000);
  assert.equal(r.counterCents, 5000);
  assert.equal(r.unpaidCents, 9000, "unpaid + failed + counter-not-paid, never cancelled");
  assert.equal(r.unpaidOrders, 3);
});

test("month and year boundaries follow the café's midnight (IST), not UTC", async () => {
  const db = freshDb();
  // 23:59 IST on 30 Nov is 18:29 UTC; 00:01 IST on 1 Dec is 18:31 UTC — the same UTC evening.
  order(db, { date: "2026-11-30", at: "2026-11-30T18:29:00.000Z", total: 1000 });
  order(db, { date: "2026-12-01", at: "2026-11-30T18:31:00.000Z", total: 2000 });
  // 31 Dec 23:59 IST and 1 Jan 00:01 IST.
  order(db, { date: "2026-12-31", at: "2026-12-31T18:29:00.000Z", total: 4000 });
  order(db, { date: "2027-01-01", at: "2026-12-31T18:31:00.000Z", total: 8000 });

  assert.equal((await report(db, "month", "2026-11")).salesCents, 1000);
  assert.equal((await report(db, "month", "2026-12")).salesCents, 6000);
  assert.equal((await report(db, "year", "2026")).salesCents, 7000);
  assert.equal((await report(db, "year", "2027")).salesCents, 8000);

  const lateNov = await report(db, "day", "2026-11-30");
  assert.equal(lateNov.series[23].salesCents, 1000, "23:59 IST is the 23:00 bucket in café time");
  const earlyDec = await report(db, "day", "2026-12-01");
  assert.equal(earlyDec.series[0].salesCents, 2000, "00:01 IST is the 00:00 bucket");

  // "Today" is the café's today: 18:31 UTC on 30 Nov is already 1 Dec in India.
  const defaultDay = salesRange("day", undefined, IST, Date.parse("2026-11-30T18:31:00.000Z"));
  assert.equal(defaultDay.date, "2026-12-01");
  assert.equal(salesRange("month", "", IST, Date.parse("2026-11-30T18:31:00.000Z")).date, "2026-12");
});

test("another café's orders never appear", async () => {
  const db = freshDb();
  order(db, { cafe: 1, date: "2026-12-02", at: "2026-12-02T06:00:00.000Z", total: 1000, items: [["Ours Chai", 1, 1000]] });
  order(db, { cafe: 2, date: "2026-12-02", at: "2026-12-02T06:00:00.000Z", total: 99900, items: [["Theirs Cake", 9, 11100]] });
  const r = await report(db, "year", "2026", 1);
  assert.equal(r.salesCents, 1000);
  assert.deepEqual(r.topItems.map((i) => i.name), ["Ours Chai"]);
  const lines = await csvLines(db, "year", "2026", 1);
  assert.equal(lines.length, 2, "the CSV has the header and this café's one order");
  assert.ok(!lines.join("").includes("Theirs"));
});

test("the chart has every bucket: 24 hours, the month's days, 12 months", async () => {
  const db = freshDb();
  order(db, { date: "2028-02-29", at: "2028-02-29T10:00:00.000Z", total: 500 });
  const month = await report(db, "month", "2028-02");
  assert.equal(month.series.length, 29, "a leap February");
  assert.equal(month.series[28].salesCents, 500);
  assert.equal((await report(db, "day", "2028-02-29")).series.length, 24);
  const year = await report(db, "year", "2028");
  assert.equal(year.series.length, 12);
  assert.equal(year.series[1].salesCents, 500, "February");
});

test("top sellers rank by quantity, then revenue, from paid orders only", async () => {
  const db = freshDb();
  const d = "2026-12-02";
  const at = "2026-12-02T06:00:00.000Z";
  order(db, { date: d, at, total: 0, items: [["Chai", 3, 3000], ["Samosa", 1, 2000]] });
  order(db, { date: d, at, total: 0, items: [["Chai", 2, 3000], ["Brownie", 1, 11000]] });
  order(db, { date: d, at, total: 0, pay: "unpaid", status: "new", items: [["Brownie", 50, 11000]] });
  const r = await report(db, "day", d);
  assert.deepEqual(r.topItems, [
    { name: "Chai", qty: 5, revenueCents: 15000 },
    { name: "Brownie", qty: 1, revenueCents: 11000 },
    { name: "Samosa", qty: 1, revenueCents: 2000 },
  ]);
});

test("CSV cells can never run as Excel formulas, and quotes and line breaks are safe", () => {
  assert.equal(csvCell("=1+1"), `"'=1+1"`);
  assert.equal(csvCell("+91 98"), `"'+91 98"`);
  assert.equal(csvCell("-5"), `"'-5"`);
  assert.equal(csvCell("@SUM(A1)"), `"'@SUM(A1)"`);
  assert.equal(csvCell("\tx"), `"'\tx"`);
  assert.equal(csvCell('Say "hi"'), `"Say ""hi"""`);
  assert.equal(csvCell("a\nb"), `"a\nb"`);
  assert.equal(csvCell(null), `""`);
  assert.equal(csvCell(12), `"12"`);
});

test("the database writes each CSV cell exactly as csvCell would", async () => {
  const db = freshDb();
  const tricky = ["=HYPERLINK(\"http://x\")", "+91 98", "-5", "@SUM(A1)", "\tx", "\rx", 'Say "hi"', "a\nb", "café ₹", "plain"];
  for (const value of tricky) {
    const id = order(db, { date: "2026-12-02", at: "2026-12-02T06:00:00.000Z", total: 29000 });
    // payment_method is written as-is, so it carries the awkward value straight into its own cell.
    db.prepare("UPDATE orders SET payment_method = ? WHERE id = ?").run(value, id);
  }
  const lines = await csvLines(db, "day", "2026-12-02");
  assert.equal(lines[0], `"Order number","Date","Time","Items","Total (INR)","Payment method","Payment status","Order status"`);
  // A cell can hold a line break, so match each expected cell against the whole body.
  const body = lines.slice(1).join("\r\n");
  for (const value of tricky) {
    assert.ok(body.includes(`,"290.00",${csvCell(value)},"confirmed",`), `${JSON.stringify(value)} is escaped like csvCell`);
  }
});

test("the CSV lists every order in the period with café-local time and its items", async () => {
  const db = freshDb();
  order(db, { date: "2026-12-01", at: "2026-11-30T18:31:00.000Z", total: 2000, items: [["Chai", 2, 1000]] });
  order(db, { date: "2026-12-01", at: "2026-12-01T05:00:00.000Z", total: 3000, pay: "unpaid", status: "cancelled" });
  const [, first, second, ...rest] = await csvLines(db, "day", "2026-12-01");
  assert.equal(rest.length, 0, "every status is listed, once");
  assert.match(first, /^"\d+","2026-12-01","00:01","2 x Chai","20\.00","razorpay","confirmed","served"$/);
  assert.match(second, /"10:30","1 x Masala Chai","30\.00","counter","unpaid","cancelled"$/);
});

test("the CSV says why the hourly job cancelled an order, so the owner can find and check it", async () => {
  const db = freshDb();
  const expired = order(db, { date: "2026-12-02", at: "2026-12-02T05:00:00.000Z", total: 1000, pay: "unpaid", status: "cancelled" });
  const unverified = order(db, { date: "2026-12-02", at: "2026-12-02T06:00:00.000Z", total: 2000, pay: "submitted", status: "cancelled" });
  db.prepare("UPDATE orders SET cancelled_reason = 'auto_expired' WHERE id = ?").run(expired);
  db.prepare("UPDATE orders SET cancelled_reason = 'auto_expired_unverified' WHERE id = ?").run(unverified);
  const [, first, second] = await csvLines(db, "day", "2026-12-02");
  assert.match(first, /"unpaid","Auto-cancelled: not paid within 24 hours"$/);
  assert.match(second, /"submitted","Auto-cancelled: UPI payment was never verified"$/);
});

test("only a real day, month or year is accepted", () => {
  for (const [period, date] of [
    ["week", "2026-12-02"],
    ["", "2026-12-02"],
    ["day", "2026-13-01"],
    ["day", "2026-02-30"],
    ["day", "2026-1-1"],
    ["day", "2026-12"],
    ["month", "2026-00"],
    ["month", "2026-12-01"],
    ["year", "26"],
    ["year", "1999"],
    ["year", "2026; DROP TABLE orders"],
  ]) {
    assert.ok(salesRange(period, date, IST).error, `${period} ${date}`);
  }
  assert.deepEqual(salesRange("month", "2026-02", IST), { period: "month", date: "2026-02", from: "2026-02-01", to: "2026-02-31" });
});

test("the report reads through the café's date index, not the whole orders table", () => {
  const db = freshDb();
  const range = salesRange("year", "2026", IST);
  for (const s of salesStatements(env(db), 1, range, IST)) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${s.sql}`).all(...s.params).map((r) => r.detail).join(" | ");
    assert.match(plan, /USING (COVERING )?INDEX idx_orders_daily_number/, plan);
    assert.doesNotMatch(plan, /SCAN o\b(?! USING)/, plan);
  }
});

test("a busy year (40,000 orders) stays a handful of rows for the Worker", async () => {
  const db = freshDb();
  const insert = db.prepare(
    "INSERT INTO orders (id, cafe_id, table_id, table_label, status, total_cents, payment_method, payment_status, paid_at, queue_no, business_date, created_at, updated_at) " +
      "VALUES (?, 1, 0, 'Counter', 'served', 25000, 'razorpay', 'confirmed', 'x', ?, ?, ?, ?)"
  );
  const item = db.prepare("INSERT INTO order_items (order_id, name, price_cents, qty) VALUES (?, ?, 12500, 2)");
  db.exec("BEGIN");
  for (let i = 0; i < 40_000; i += 1) {
    const day = new Date(Date.UTC(2026, 0, 1) + (i % 365) * 86_400_000).toISOString().slice(0, 10);
    const id = `Y${i}`;
    insert.run(id, Math.floor(i / 365) + 1, day, `${day}T06:00:00.000Z`, `${day}T06:00:00.000Z`);
    item.run(id, `Item ${i % 30}`);
  }
  db.exec("COMMIT");

  const range = salesRange("year", "2026", IST);
  const results = await env(db).DB.batch(salesStatements(env(db), 1, range, IST));
  const rows = results.reduce((n, r) => n + r.results.length, 0);
  assert.ok(rows <= 1 + 12 + 10 + 1, `the Worker receives ${rows} rows, not 40,000`);

  // The Worker's own share of the work: shaping those rows into the report.
  const started = performance.now();
  const r = salesReport(range, results);
  const workerMs = performance.now() - started;
  assert.equal(r.orders, 40_000);
  assert.equal(r.salesCents, 40_000 * 25000);
  assert.ok(workerMs < 5, `report shaping took ${workerMs.toFixed(2)} ms`);

  // The year's CSV: the database writes 12 monthly blocks of text; the Worker gets 12 values to join, never
  // 40,000 rows to format (that took ~80 ms of CPU; joining the blocks ~12 ms for this size, ~1 ms a month).
  const chunks = await env(db).DB.batch(salesCsvStatements(env(db), 1, range, IST));
  assert.equal(chunks.length, 12);
  assert.ok(chunks.every((c) => c.results.length === 1), "one text value per month");
  const csv = salesCsv(chunks);
  assert.equal(csv.split("\r\n").length - 2, 40_000, "one line per order");
});

test("busiest bucket: the top hour of a day, day of a month, month of a year", async () => {
  const db = freshDb();
  // 17:30 IST = 12:00 UTC. Two orders in the 5 PM hour beat one bigger-than-each at 9 AM.
  order(db, { date: "2026-12-02", at: "2026-12-02T03:30:00.000Z", total: 5000 }); // 09:00 IST
  order(db, { date: "2026-12-02", at: "2026-12-02T12:00:00.000Z", total: 4000 }); // 17:30 IST
  order(db, { date: "2026-12-02", at: "2026-12-02T12:20:00.000Z", total: 4400 }); // 17:50 IST
  order(db, { date: "2026-12-14", at: "2026-12-14T06:00:00.000Z", total: 20000 });
  order(db, { date: "2026-03-05", at: "2026-03-05T06:00:00.000Z", total: 50000 });

  assert.deepEqual((await report(db, "day", "2026-12-02")).busiest, { key: 17, salesCents: 8400, orders: 2 });
  assert.deepEqual((await report(db, "month", "2026-12")).busiest, { key: 14, salesCents: 20000, orders: 1 });
  assert.deepEqual((await report(db, "year", "2026")).busiest, { key: 3, salesCents: 50000, orders: 1 });
  assert.equal((await report(db, "day", "2026-12-03")).busiest, null, "nothing sold, no busiest");
});

test("trend compares with the period just before, and says nothing when that sold nothing", async () => {
  const db = freshDb();
  order(db, { date: "2026-12-01", at: "2026-12-01T06:00:00.000Z", total: 10000 });
  order(db, { date: "2026-12-02", at: "2026-12-02T06:00:00.000Z", total: 11800 });
  order(db, { date: "2026-11-15", at: "2026-11-15T06:00:00.000Z", total: 23000 });
  order(db, { date: "2026-12-02", at: "2026-12-02T07:00:00.000Z", total: 5000, pay: "unpaid", status: "new" }); // not a sale

  const day = await report(db, "day", "2026-12-02");
  assert.equal(day.previousSalesCents, 10000);
  assert.equal(day.trendPct, 18, "11,800 vs 10,000");
  const month = await report(db, "month", "2026-12");
  assert.equal(month.previousSalesCents, 23000);
  assert.equal(month.trendPct, -5, "21,800 vs 23,000 is -5.2%");
  assert.equal((await report(db, "day", "2026-12-01")).trendPct, null, "30 Nov sold nothing");
  assert.equal((await report(db, "year", "2026")).trendPct, null, "2025 sold nothing");
  assert.equal((await report(db, "year", "2000")).trendPct, null, "no year before 2000 to compare");
});
