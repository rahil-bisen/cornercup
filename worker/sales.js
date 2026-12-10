// Sales reports for the owner: one day, month or year, by the café's own business date.
//
// Everything is computed in SQL with GROUP BY, in one D1 batch, so the Worker only ever handles a few
// dozen aggregated rows whatever the period. Orders are picked by business_date (set in the café's time
// zone when the order is placed), never by created_at, so "today" and month boundaries follow the café's
// clock. Orders from before daily numbers existed have no business_date and are not in any report.
import { cafeDay } from "./orders.js";

// Sales are money actually taken: paid online, or marked paid at the counter (staff stamp paid_at; an
// older row where a guest only chose the counter says 'counter' with no paid_at and is still owed).
// Cancelled orders never count. Unpaid is everything else that wasn't cancelled.
const PAID = "(o.payment_status = 'confirmed' OR (o.payment_status = 'counter' AND o.paid_at IS NOT NULL))";
const SALE = `${PAID} AND o.status != 'cancelled'`;
const UNPAID = `NOT ${PAID} AND o.status != 'cancelled'`;
// Matches the partial index idx_orders_daily_number (cafe_id, business_date, queue_no), which only holds
// rows with both set; every order with a business date has its daily number.
const IN_PERIOD = "o.cafe_id = ? AND o.business_date BETWEEN ? AND ? AND o.queue_no IS NOT NULL";

const PERIODS = {
  day: { pattern: /^\d{4}-\d{2}-\d{2}$/, of: (today) => today },
  month: { pattern: /^\d{4}-\d{2}$/, of: (today) => today.slice(0, 7) },
  year: { pattern: /^\d{4}$/, of: (today) => today.slice(0, 4) },
};

function realDate(day) {
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

// The period and date asked for, as an inclusive business_date range. `date` defaults to today in the
// café's time zone. Returns { error } for anything that isn't a real day, month or year.
export function salesRange(period, date, tzOffsetMin, nowMs = Date.now()) {
  const spec = PERIODS[period];
  if (!spec) return { error: "Choose a day, month or year." };
  const value = date == null || date === "" ? spec.of(cafeDay(nowMs, tzOffsetMin).businessDate) : String(date);
  if (!spec.pattern.test(value)) return { error: "That date isn't valid for this period." };
  const year = Number(value.slice(0, 4));
  if (year < 2000 || year > 2100) return { error: "Choose a year between 2000 and 2100." };
  if (period === "day" && !realDate(value)) return { error: "That date doesn't exist." };
  if (period === "month" && !realDate(`${value}-01`)) return { error: "That month doesn't exist." };
  if (period === "day") return { period, date: value, from: value, to: value };
  if (period === "month") return { period, date: value, from: `${value}-01`, to: `${value}-31` };
  return { period, date: value, from: `${value}-01-01`, to: `${value}-12-31` };
}

// One period earlier (step -1) or later (+1). The owner board's ← → buttons use this too.
export function shiftSalesDate(period, value, step) {
  if (period === "day") {
    const d = new Date(`${value}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + step);
    return d.toISOString().slice(0, 10);
  }
  if (period === "month") {
    const [y, m] = value.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + step, 1)).toISOString().slice(0, 7);
  }
  return String(Number(value) + step);
}

// SQLite date modifier for the café's offset from UTC, e.g. "+330 minutes".
const offsetModifier = (tzOffsetMin) => `${Number(tzOffsetMin) >= 0 ? "+" : ""}${Number(tzOffsetMin) || 0} minutes`;

// The bucket an order falls in: the café-local hour for a day, the day of the month, the month of the year.
function bucketSql(period) {
  if (period === "day") return "CAST(strftime('%H', o.created_at, ?) AS INTEGER)";
  if (period === "month") return "CAST(substr(o.business_date, 9, 2) AS INTEGER)";
  return "CAST(substr(o.business_date, 6, 2) AS INTEGER)";
}

export function salesStatements(env, cafeId, range, tzOffsetMin) {
  const where = [cafeId, range.from, range.to];
  const bucketBinds = range.period === "day" ? [offsetModifier(tzOffsetMin)] : [];
  // The period before, for the trend. Before year 2000 there is none: it matches nothing.
  const prev = salesRange(range.period, shiftSalesDate(range.period, range.date, -1), tzOffsetMin);
  return [
    env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN ${SALE} THEN o.total_cents END), 0) AS sales_cents,
         COALESCE(SUM(CASE WHEN ${SALE} THEN 1 ELSE 0 END), 0) AS orders,
         COALESCE(SUM(CASE WHEN ${SALE} AND o.payment_status = 'confirmed' THEN o.total_cents END), 0) AS online_cents,
         COALESCE(SUM(CASE WHEN ${SALE} AND o.payment_status = 'counter' THEN o.total_cents END), 0) AS counter_cents,
         COALESCE(SUM(CASE WHEN ${UNPAID} THEN o.total_cents END), 0) AS unpaid_cents,
         COALESCE(SUM(CASE WHEN ${UNPAID} THEN 1 ELSE 0 END), 0) AS unpaid_orders
       FROM orders o WHERE ${IN_PERIOD}`
    ).bind(...where),
    env.DB.prepare(
      `SELECT ${bucketSql(range.period)} AS bucket, SUM(o.total_cents) AS sales_cents, COUNT(*) AS orders
       FROM orders o WHERE ${IN_PERIOD} AND ${SALE} GROUP BY bucket ORDER BY bucket`
    ).bind(...bucketBinds, ...where),
    env.DB.prepare(
      `SELECT oi.name AS name, SUM(oi.qty) AS qty, SUM(oi.qty * oi.price_cents) AS revenue_cents
       FROM orders o JOIN order_items oi ON oi.order_id = o.id
       WHERE ${IN_PERIOD} AND ${SALE} AND oi.price_cents >= 0
       GROUP BY oi.name ORDER BY qty DESC, revenue_cents DESC, oi.name ASC LIMIT 10`
    ).bind(...where),
    // Chosen options ("Oat" in "Milk"), from each line's snapshot, counted by quantity.
    // shortcut: the 40 most chosen options only; a group's share is out of those, enough for a café menu.
    env.DB.prepare(
      `SELECT json_extract(j.value, '$.group') AS grp, json_extract(j.value, '$.name') AS opt, SUM(oi.qty) AS qty
       FROM orders o JOIN order_items oi ON oi.order_id = o.id, json_each(oi.options) j
       WHERE ${IN_PERIOD} AND ${SALE} AND oi.options IS NOT NULL
       GROUP BY grp, opt ORDER BY qty DESC, grp ASC, opt ASC LIMIT 40`
    ).bind(...where),
    env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN ${SALE} THEN o.total_cents END), 0) AS sales_cents FROM orders o WHERE ${IN_PERIOD}`).bind(
      cafeId,
      prev.error ? "" : prev.from,
      prev.error ? "" : prev.to
    ),
  ];
}

// The bucket with the most sales (the earliest on a tie), or null when nothing sold.
function busiestBucket(series) {
  const top = series.reduce((best, b) => (b.salesCents > (best ? best.salesCents : 0) ? b : best), null);
  return top ? { ...top } : null;
}

// Whole-percent change from the period before; null when that period sold nothing.
function trendPct(salesCents, previousCents) {
  return previousCents > 0 ? Math.round(((salesCents - previousCents) / previousCents) * 100) : null;
}

// The top options with their share of their group: "Oat · Milk · 38%".
function topOptions(rows) {
  const groupTotals = new Map();
  for (const r of rows) groupTotals.set(r.grp, (groupTotals.get(r.grp) || 0) + Number(r.qty));
  return rows.slice(0, 10).map((r) => ({
    group: r.grp,
    name: r.opt,
    qty: Number(r.qty) || 0,
    sharePct: Math.round((Number(r.qty) / groupTotals.get(r.grp)) * 100),
  }));
}

// The chart's buckets, every one present (zero when nothing sold): 24 hours, the month's days, 12 months.
function bucketKeys(range) {
  if (range.period === "day") return Array.from({ length: 24 }, (_, h) => h);
  if (range.period === "year") return Array.from({ length: 12 }, (_, m) => m + 1);
  const [y, m] = range.date.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: days }, (_, d) => d + 1);
}

export function salesReport(range, [summary, series, items, options = { results: [] }, previous = { results: [] }]) {
  const s = (summary.results || [])[0] || {};
  const salesCents = Number(s.sales_cents) || 0;
  const orders = Number(s.orders) || 0;
  const byBucket = new Map((series.results || []).map((r) => [Number(r.bucket), r]));
  const buckets = bucketKeys(range).map((key) => ({
    key,
    salesCents: Number((byBucket.get(key) || {}).sales_cents) || 0,
    orders: Number((byBucket.get(key) || {}).orders) || 0,
  }));
  const previousSalesCents = Number(((previous.results || [])[0] || {}).sales_cents) || 0;
  return {
    period: range.period,
    date: range.date,
    from: range.from,
    to: range.to,
    salesCents,
    orders,
    averageCents: orders ? Math.round(salesCents / orders) : 0,
    onlineCents: Number(s.online_cents) || 0,
    counterCents: Number(s.counter_cents) || 0,
    unpaidCents: Number(s.unpaid_cents) || 0,
    unpaidOrders: Number(s.unpaid_orders) || 0,
    series: buckets,
    busiest: busiestBucket(buckets),
    previousSalesCents,
    trendPct: trendPct(salesCents, previousSalesCents),
    topItems: (items.results || []).map((r) => ({
      name: r.name,
      qty: Number(r.qty) || 0,
      revenueCents: Number(r.revenue_cents) || 0,
    })),
    topOptions: topOptions(options.results || []),
  };
}

// One CSV cell, safe to open in Excel: a value starting with =, +, -, @ (or a tab or carriage return) is
// prefixed with ' so it can never run as a formula, and every cell is quoted with quotes doubled.
export function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

// The same rule as csvCell, written in SQL so the database builds the CSV text.
const sqlCell = (expr) => {
  const value = `COALESCE(${expr}, '')`;
  return (
    `('"' || replace(CASE WHEN substr(${value}, 1, 1) IN ('=', '+', '-', '@', char(9), char(13)) ` +
    `THEN '''' || ${value} ELSE ${value} END, '"', '""') || '"')`
  );
};

export const CSV_HEADER = ["Order number", "Date", "Time", "Items", "Total (INR)", "Payment method", "Payment status", "Order status"];

const CSV_LINE = [
  "o.queue_no",
  "o.business_date",
  "strftime('%H:%M', o.created_at, ?1)",
  "(SELECT group_concat(oi.qty || ' x ' || oi.name, '; ') FROM order_items oi WHERE oi.order_id = o.id)",
  "printf('%.2f', o.total_cents / 100.0)",
  "o.payment_method",
  "o.payment_status",
  // Auto-cancelled tickets say why, so the owner can tell them from a staff Cancel and check their bank app.
  "CASE o.cancelled_reason WHEN 'auto_expired' THEN 'Auto-cancelled: not paid within 24 hours' " +
    "WHEN 'auto_expired_unverified' THEN 'Auto-cancelled: UPI payment was never verified' ELSE o.status END",
]
  .map(sqlCell)
  .join(" || ',' || ");

// The CSV export: one line per order in the period (every status), items in one cell, café-local time.
// The database writes the CSV text, one month per statement, so the Worker only joins at most 12 strings:
// building 40,000 lines in the Worker takes ~80 ms, far over the Free plan's 10 ms of CPU. Joining the
// blocks costs ~1 ms for a month and ~12 ms for a 40,000-order year (measured in Node).
// shortcut: a year past ~30,000 orders can exceed the Free plan's 10 ms; offer month exports then.
// shortcut: one month must fit in one D1 value (about 2 MB, ~20,000 orders); split by day past that.
export function salesCsvStatements(env, cafeId, range, tzOffsetMin) {
  const months =
    range.period === "year"
      ? Array.from({ length: 12 }, (_, m) => {
          const ym = `${range.date}-${String(m + 1).padStart(2, "0")}`;
          return [`${ym}-01`, `${ym}-31`];
        })
      : [[range.from, range.to]];
  return months.map(([from, to]) =>
    env.DB.prepare(
      `SELECT group_concat(line, char(13) || char(10)) AS csv FROM (
         SELECT ${CSV_LINE} AS line FROM orders o
         WHERE o.cafe_id = ?2 AND o.business_date BETWEEN ?3 AND ?4 AND o.queue_no IS NOT NULL
         ORDER BY o.business_date, o.queue_no
       )`
    ).bind(offsetModifier(tzOffsetMin), cafeId, from, to)
  );
}

export function salesCsv(chunkResults) {
  const lines = [CSV_HEADER.map(csvCell).join(",")];
  for (const result of chunkResults) {
    const csv = ((result.results || [])[0] || {}).csv;
    if (csv) lines.push(csv);
  }
  // The byte-order mark makes Excel read the file as UTF-8 (café and item names, ₹).
  return `﻿${lines.join("\r\n")}\r\n`;
}
