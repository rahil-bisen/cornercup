// Checkout claims: one row per browser checkout, so a retry after a lost reply is the same checkout
// and not a second order. Every statement here is static SQL with positional binds; no statement
// splices a SELECT result into a later statement of the same batch. No imports, so nothing in
// worker/api.js becomes circular.

// How long a claim may sit in 'claimed' before another attempt may take it over. Long enough for a
// normal order round trip, short enough that a Worker killed mid-request does not strand a guest.
export const CLAIM_LEASE_MS = 30_000;

// Mirrors createOrder's rules so both handlers derive the same fingerprint from the same body.
// Checks that need the database (menu ownership, sold out, table ownership) stay in api.js.
// The longest note a guest may attach to one dish.
export const ITEM_NOTE_MAX = 120;
// Most options one cart line may carry.
const LINE_OPTIONS_MAX = 30;

// A cart/order line's identity: the item plus its chosen options in id order. A plain item's key is
// just its id, exactly what the cart used before options existed, so old carts and fingerprints match.
export function lineKey(itemId, optionIds = []) {
  const ids = [...new Set((optionIds || []).map(Number))].sort((a, b) => a - b);
  return ids.length ? `${Number(itemId)}:${ids.join(".")}` : String(Number(itemId));
}

// Most of one line a checkout can carry; the menu's MAX_QTY (src/lib/cartLines.js) is the same number.
export const MAX_LINE_QTY = 20;

export function normalizeCheckoutBody(body, { counter }) {
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) return { error: "empty" };
  if (rawItems.length > 40) return { error: "too_many" };
  const paymentMethod = body.paymentMethod === undefined ? "counter" : body.paymentMethod;
  if (!["counter", "razorpay", "cashfree"].includes(paymentMethod)) return { error: "payment_method" };

  // One entry per line: an item with its chosen options (none for a plain item). Two lines with the same
  // item and options are one line; their notes are both kept, in the order sent, so the kitchen never
  // loses one. Prices are never read from the body.
  const byKey = new Map();
  for (const item of rawItems) {
    const itemId = Number(item && item.itemId);
    const qty = Math.floor(Number(item && item.qty));
    if (!Number.isFinite(itemId) || !Number.isFinite(qty) || qty < 1) return { error: "item" };
    if (item.note !== undefined && item.note !== null && typeof item.note !== "string") return { error: "item" };
    const rawOptions = item.optionIds === undefined || item.optionIds === null ? [] : item.optionIds;
    if (!Array.isArray(rawOptions) || rawOptions.length > LINE_OPTIONS_MAX) return { error: "item" };
    const optionIds = [...new Set(rawOptions.map(Number))].sort((a, b) => a - b);
    if (optionIds.some((id) => !Number.isInteger(id) || id < 1)) return { error: "item" };
    const key = lineKey(itemId, optionIds);
    const line = byKey.get(key) || { key, itemId, optionIds, qty: 0, note: "" };
    line.qty = Math.min(MAX_LINE_QTY, line.qty + qty);
    const note = String(item.note || "").replace(/\s+/g, " ").trim().slice(0, ITEM_NOTE_MAX);
    if (note) line.note = (line.note ? `${line.note}; ${note}` : note).slice(0, ITEM_NOTE_MAX);
    byKey.set(key, line);
  }
  const lines = [...byKey.values()];
  if (lines.length > 40) return { error: "too_many" };
  // Per item: the total quantity across its lines, and (plain lines only) the note. Kept for callers
  // that only need the item ids.
  const wanted = new Map();
  const notes = new Map();
  for (const line of lines) {
    wanted.set(line.itemId, (wanted.get(line.itemId) || 0) + line.qty);
    if (!line.optionIds.length && line.note) notes.set(line.itemId, line.note);
  }

  const loyalty = checkoutLoyaltyFields(body);
  if (loyalty === false) return { error: "loyalty" };

  return {
    lines,
    wanted,
    notes,
    note: String(body.note || "").trim().slice(0, 300),
    paymentMethod,
    tableId: counter ? null : Number(body.tableId),
    loyalty,
  };
}

// The optional loyalty part of a checkout: the guest's mobile number (stamps), the free reward, a
// win-back code or the offer already on file for this number, and WhatsApp offers consent. Null when
// the guest sent none of them, false when something is malformed. Same rule as cashfree.js indianMobile.
function checkoutLoyaltyFields(body) {
  const out = {};
  if (body.loyaltyPhone !== undefined && body.loyaltyPhone !== null && body.loyaltyPhone !== "") {
    const digits = String(body.loyaltyPhone).replace(/[\s-]/g, "").replace(/^(\+91|91|0)(?=\d{10}$)/, "");
    if (!/^[6-9]\d{9}$/.test(digits)) return false;
    out.phone = digits;
  }
  if (body.loyaltyReward === true) out.reward = true;
  if (body.offerCode !== undefined && body.offerCode !== null && body.offerCode !== "") {
    const code = String(body.offerCode).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length < 4 || code.length > 12) return false;
    out.code = code;
  }
  // The offer on file used to apply on the number alone; it now needs its code (offerCode).
  if (body.useOffer === true) return false;
  if (body.offersOptIn === true) out.optIn = true;
  // A reward and consent belong to a number; only one discount per order.
  if ((out.reward || out.optIn) && !out.phone) return false;
  if (out.reward && out.code) return false;
  return Object.keys(out).length ? out : null;
}

async function digestHex(message) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The canonical form of a checkout: café identity, the café-facing table number (dine-in only), the
// note, the payment method, and every item id with its aggregated quantity in id order. Same cart
// means the same string means the same hash, whatever order the browser listed the lines in.
// Prices are deliberately absent: they belong to the server and a price change must not turn a
// retry into a different checkout.
// A per-item note is part of the checkout, so it is part of the fingerprint, but only when there is
// one: a cart without item notes hashes exactly as it did before notes existed.
// Loyalty fields join the hash the same way, only when present, so every older checkout hashes as before.
// A line with options adds `options` (its sorted option ids); a cart of plain items hashes exactly as
// it did before options existed. `lines` comes from normalizeCheckoutBody; `wanted`/`notes` alone is
// the older form, still accepted.
export async function orderFingerprint({ cafeId, counter, tableId, note, paymentMethod, lines = null, wanted, notes = new Map(), loyalty = null }) {
  const source = lines || [...wanted.entries()].map(([itemId, qty]) => ({ key: String(itemId), itemId, optionIds: [], qty, note: notes.get(itemId) || "" }));
  const items = source
    .map((line) => ({
      itemId: line.itemId,
      ...(line.optionIds.length ? { options: line.optionIds } : {}),
      qty: line.qty,
      ...(line.note ? { note: line.note } : {}),
    }))
    .sort((a, b) => a.itemId - b.itemId || lineKey(a.itemId, a.options).localeCompare(lineKey(b.itemId, b.options)));

  return digestHex(
    JSON.stringify({
      v: 1,
      cafeId: Number(cafeId),
      tableId: counter ? null : Number(tableId),
      note,
      paymentMethod,
      items,
      ...(loyalty ? { loyalty } : {}),
    })
  );
}

/* --------------------------------------------------------------- statements */

// S1 — reserve the key. changes === 1 means this request owns it.
export function claimStatement(env, { cafeId, key, fingerprint, lease, now }) {
  return env.DB.prepare(
    "INSERT OR IGNORE INTO checkout_claims " +
      "(cafe_id, idempotency_key, fingerprint, state, lease, order_id, created_at, updated_at) " +
      "VALUES (?, ?, ?, 'claimed', ?, NULL, ?, ?)"
  ).bind(cafeId, key, fingerprint, lease, now, now);
}

// S2
export function claimReadStatement(env, { cafeId, key }) {
  return env.DB.prepare(
    "SELECT state, order_id, fingerprint, lease, updated_at FROM checkout_claims " +
      "WHERE cafe_id = ? AND idempotency_key = ?"
  ).bind(cafeId, key);
}

// S3 — take over a claim whose owner died before committing.
export function takeoverStatement(env, { cafeId, key, fingerprint, lease, now, staleBefore }) {
  return env.DB.prepare(
    "UPDATE checkout_claims SET lease = ?, updated_at = ? " +
      "WHERE cafe_id = ? AND idempotency_key = ? AND state = 'claimed' " +
      "AND fingerprint = ? AND updated_at < ?"
  ).bind(lease, now, cafeId, key, fingerprint, staleBefore);
}

// S4 — give a key back when nothing was written.
export function releaseStatement(env, { cafeId, key, lease }) {
  return env.DB.prepare(
    "DELETE FROM checkout_claims WHERE cafe_id = ? AND idempotency_key = ? " +
      "AND state = 'claimed' AND lease = ?"
  ).bind(cafeId, key, lease);
}

/* ------------------------------------------------------------- daily numbers */

// The café's own calendar day for a moment in time: its date ("2026-11-28") and the UTC instants
// where that day starts and ends. A café's order numbers restart at 1 when this date changes, which is
// local midnight for that café, not UTC midnight.
export function cafeDay(nowMs, tzOffsetMinutes) {
  const offset = Number.isFinite(Number(tzOffsetMinutes)) ? Number(tzOffsetMinutes) : 330;
  const local = nowMs + offset * 60_000;
  const midnight = Math.floor(local / 86_400_000) * 86_400_000;
  return {
    businessDate: new Date(midnight).toISOString().slice(0, 10),
    dayStart: new Date(midnight - offset * 60_000).toISOString(),
    dayEnd: new Date(midnight + 86_400_000 - offset * 60_000).toISOString(),
  };
}

// The next daily number, computed inside the INSERT itself, so no other statement can run between
// reading the highest number and writing the next one. It counts this café's orders for this business
// date, plus (on the day this feature ships) the café's orders from earlier the same day that were
// numbered before business_date existed, so today's numbering carries on instead of restarting at 1.
// The partial unique index idx_orders_daily_number backs this up: a duplicate can never be stored.
const DAILY_NUMBER =
  "(SELECT COALESCE(MAX(queue_no), 0) + 1 FROM orders WHERE cafe_id = ? AND queue_no IS NOT NULL " +
  "AND (business_date = ? OR (business_date IS NULL AND created_at >= ? AND created_at < ?)))";

// S5 — the arbitration. The order exists only while this request still owns the claim under its own
// lease, so an abandonment that committed first suppresses the insert entirely (changes === 0,
// nothing thrown) and the number subquery is never evaluated. Every order, dine-in or counter, gets
// the café's next daily number.
export function orderInsertStatement(env, p) {
  const day = p.businessDate
    ? { businessDate: p.businessDate, dayStart: p.dayStart, dayEnd: p.dayEnd }
    : cafeDay(Number.isFinite(Date.parse(p.now)) ? Date.parse(p.now) : Date.now(), p.tzOffsetMin);
  const guard =
    " WHERE EXISTS (SELECT 1 FROM checkout_claims WHERE cafe_id = ? AND idempotency_key = ? " +
    "AND state = 'claimed' AND lease = ? AND fingerprint = ?)";

  return env.DB.prepare(
    "INSERT INTO orders (id, cafe_id, table_id, table_label, note, status, total_cents, " +
      "payment_method, payment_status, queue_no, business_date, idempotency_key, fingerprint, track_nonce, " +
      "track_hash, location_verdict, location_distance_m, created_at, updated_at) " +
      "SELECT ?, ?, ?, ?, ?, 'new', ?, ?, 'unpaid', " +
      DAILY_NUMBER +
      ", ?, ?, ?, ?, ?, ?, ?, ?, ?" +
      guard
  ).bind(
    p.id,
    p.cafeId,
    p.counter ? 0 : p.tableId,
    p.counter ? "Counter" : p.tableLabel,
    p.note,
    p.totalCents,
    p.paymentMethod,
    p.cafeId,
    day.businessDate,
    day.dayStart,
    day.dayEnd,
    day.businessDate,
    p.key,
    p.fingerprint,
    p.trackNonce == null ? null : p.trackNonce,
    p.trackHash == null ? null : p.trackHash,
    p.locationVerdict == null ? null : p.locationVerdict,
    p.locationDistanceM == null ? null : p.locationDistanceM,
    p.now,
    p.now,
    p.cafeId,
    p.key,
    p.lease,
    p.fingerprint
  );
}

// True when a write failed only because another order took the same daily number at the same moment.
// The insert computes the number itself, so this should never happen; if it ever does, the unique
// index has refused the duplicate and the caller may simply try again, which reads the new maximum.
export function isDailyNumberCollision(err) {
  const message = String((err && err.message) || err || "");
  return /UNIQUE constraint failed:\s*orders\.cafe_id,\s*orders\.business_date,\s*orders\.queue_no/i.test(message);
}

// S6 — attach an item only to the order this batch just wrote. The guard repeats café, key and
// fingerprint because freshOrderId() is a SELECT followed by an INSERT: if S5 were suppressed and the
// generated id happened to collide with an unrelated order, an id-only guard would attach these rows
// to somebody else's ticket.
export function itemInsertStatement(env, p, fail = false) {
  return env.DB.prepare(
    "INSERT INTO order_items (order_id, menu_item_id, name, emoji, price_cents, qty, note, serve_instantly, options, line_key) " +
      "SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (" +
      "SELECT 1 FROM orders WHERE id = ? AND cafe_id = ? AND idempotency_key = ? AND fingerprint = ?)"
  ).bind(
    p.orderId,
    p.menuItemId,
    fail ? null : p.name,
    p.emoji,
    p.priceCents,
    p.qty,
    p.note || "",
    p.serveInstantly ? 1 : 0,
    // The chosen options as they were priced (JSON), and the line's identity; null for a plain line.
    p.options && p.options.length ? JSON.stringify(p.options) : null,
    p.lineKey || null,
    p.orderId,
    p.cafeId,
    p.key,
    p.fingerprint
  );
}

// S7 — the commit marker, last in the batch, in the same transaction.
export function commitClaimStatement(env, { cafeId, key, lease, orderId, now }) {
  return env.DB.prepare(
    "UPDATE checkout_claims SET state = 'committed', order_id = ?, updated_at = ? " +
      "WHERE cafe_id = ? AND idempotency_key = ? AND state = 'claimed' AND lease = ?"
  ).bind(orderId, now, cafeId, key, lease);
}

// The whole order write, as one transaction: order, every item, then the commit marker.
export function orderBatch(env, p, { failItem = false } = {}) {
  return [
    orderInsertStatement(env, p),
    ...p.items.map((item) =>
      itemInsertStatement(
        env,
        {
          ...item,
          orderId: p.id,
          cafeId: p.cafeId,
          key: p.key,
          fingerprint: p.fingerprint,
        },
        failItem
      )
    ),
    commitClaimStatement(env, { cafeId: p.cafeId, key: p.key, lease: p.lease, orderId: p.id, now: p.now }),
  ];
}

// A1 — the tombstone. Only ever reached when no claim and no order exist for the key, and it makes
// the key permanently unusable for order creation.
export function tombstoneStatement(env, { cafeId, key, fingerprint, now }) {
  return env.DB.prepare(
    "INSERT OR IGNORE INTO checkout_claims " +
      "(cafe_id, idempotency_key, fingerprint, state, lease, order_id, created_at, updated_at) " +
      "VALUES (?, ?, ?, 'abandoned', '', NULL, ?, ?)"
  ).bind(cafeId, key, fingerprint, now, now);
}

// A2 — abandon a live claim. The state guard means a claim that already committed is never touched.
export function abandonClaimStatement(env, { cafeId, key, fingerprint, now }) {
  return env.DB.prepare(
    "UPDATE checkout_claims SET state = 'abandoned', updated_at = ? " +
      "WHERE cafe_id = ? AND idempotency_key = ? AND state = 'claimed' AND fingerprint = ?"
  ).bind(now, cafeId, key, fingerprint);
}

// A staff payment-status change, split into the SET fragments it always uses so the handler and the
// test harness apply exactly the same statement. `guardPaid` puts `payment_status != 'confirmed'` in
// the WHERE clause. "unpaid", "submitted" and "failed" must never undo a confirmed payment, and
// "counter" (paid at the counter) must never overwrite one either: it would rewrite an online payment's
// method, time and record as cash. Only "confirmed" itself stays unguarded.
export function paymentStatusSets(paymentStatus, now) {
  if (paymentStatus === "counter") {
    return {
      sets: ["payment_status = ?", "payment_method = 'counter'", "paid_at = ?"],
      params: [paymentStatus, now],
      guardPaid: true,
    };
  }
  if (paymentStatus === "confirmed") {
    return { sets: ["payment_status = ?", "paid_at = ?"], params: [paymentStatus, now], guardPaid: false };
  }
  return { sets: ["payment_status = ?", "paid_at = NULL"], params: [paymentStatus], guardPaid: true };
}

// The staff order update as one statement. When the new payment status would un-pay a ticket, the
// guard is part of the WHERE clause, so a payment confirmed between the request's read and this write
// cannot be overwritten: zero changed rows means "already paid", never "try again".
//
// `expectedStatus`, when given, is the status this request saw. It rides in the WHERE clause too, so if
// another staff member moved the ticket in between, nothing is written (zero rows) and the caller can
// say so instead of silently overwriting their change.
// No money ever taken on the ticket: not paid online, no "Payment received", nothing paid before an
// addition. 'submitted' (the guest says they paid by UPI) is left out: staff still have to check it.
export const NEVER_PAID_SQL = "payment_status IN ('unpaid', 'failed', 'counter') AND paid_at IS NULL AND paid_cents = 0";
// The guest says they paid by UPI and staff never checked it: no money recorded on the ticket.
export const UNVERIFIED_SQL = "payment_status = 'submitted' AND paid_at IS NULL AND paid_cents = 0";

export function staffOrderUpdateStatement(env, { cafeId, orderId, sets, params, guardPaid, expectedStatus, guardNeverPaid, guardUnverified }) {
  const guard = guardPaid ? " AND payment_status != 'confirmed'" : "";
  const statusGuard = expectedStatus ? " AND status = ?" : "";
  const neverPaidGuard = guardNeverPaid ? ` AND ${NEVER_PAID_SQL}` : "";
  const unverifiedGuard = guardUnverified ? ` AND ${UNVERIFIED_SQL}` : "";
  return env.DB.prepare(`UPDATE orders SET ${sets.join(", ")} WHERE id = ? AND cafe_id = ?${guard}${statusGuard}${neverPaidGuard}${unverifiedGuard}`).bind(
    ...params,
    orderId,
    cafeId,
    ...(expectedStatus ? [expectedStatus] : [])
  );
}

// The guest's pay-at-counter choice, as one guarded statement. It only changes how the bill will be
// paid: the order stays unpaid until staff press "Payment received" (payment_status 'counter' with
// paid_at), so a promise to pay is never counted as cash collected. The status guard is evaluated
// inside the write, so a payment the gateway or staff confirmed concurrently is never replaced. Zero
// changed rows therefore means "already settled", never "retry".
export function counterPaymentStatement(env, { cafeId, orderId, now }) {
  return env.DB.prepare(
    "UPDATE orders SET payment_method = 'counter', payment_status = 'unpaid', updated_at = ? " +
      "WHERE id = ? AND cafe_id = ? AND payment_status IN ('unpaid', 'submitted', 'failed')"
  ).bind(now, orderId, cafeId);
}

/* ------------------------------------------------------ adding to an order */

// Money already taken on a ticket (as in api.js PAID_SQL), for statements on the orders row itself.
const ROW_PAID_SQL = "(payment_status = 'confirmed' OR (payment_status = 'counter' AND paid_at IS NOT NULL))";

// The whole addition as one transaction. B1 writes the addition row only while the order is still
// open, from today, and exactly as the request read it (payment status, payment ref and round): a
// payment or another addition that landed in between makes it write nothing, and the guarded
// statements after it then write nothing either. A replayed key hits the primary key and is ignored,
// and its old row carries another request's lease, so a retry can never add the items twice.
// The daily number is never touched: the order keeps its id and queue_no.
export function addItemsBatch(env, p) {
  const mine = "SELECT 1 FROM order_additions WHERE order_id = ? AND idempotency_key = ? AND lease = ?";
  return [
    env.DB.prepare(
      "INSERT OR IGNORE INTO order_additions (order_id, cafe_id, idempotency_key, fingerprint, lease, add_round, added_cents, prev_payment, created_at) " +
        "SELECT id, cafe_id, ?, ?, ?, add_round + 1, ?, " +
        `CASE WHEN ${ROW_PAID_SQL} THEN json_object('method', payment_method, 'status', payment_status, 'ref', payment_ref, 'txn', payment_txn, 'paidAt', paid_at, 'cents', total_cents - paid_cents) ELSE NULL END, ? ` +
        "FROM orders WHERE id = ? AND cafe_id = ? AND status NOT IN ('served', 'cancelled') AND business_date = ? " +
        "AND payment_status = ? AND COALESCE(payment_ref, '') = ? AND add_round = ?"
    ).bind(p.key, p.fingerprint, p.lease, p.addedCents, p.now, p.orderId, p.cafeId, p.businessDate, p.seen.paymentStatus, p.seen.paymentRef || "", p.seen.round),
    ...p.items.map((item) =>
      env.DB.prepare(
        "INSERT INTO order_items (order_id, menu_item_id, name, emoji, price_cents, qty, note, serve_instantly, options, line_key, add_round) " +
          `SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, add_round FROM order_additions WHERE order_id = ? AND idempotency_key = ? AND lease = ?`
      ).bind(
        p.orderId,
        item.menuItemId,
        item.name,
        item.emoji,
        item.priceCents,
        item.qty,
        item.note || "",
        item.serveInstantly ? 1 : 0,
        item.options && item.options.length ? JSON.stringify(item.options) : null,
        item.lineKey || null,
        p.orderId,
        p.key,
        p.lease
      )
    ),
    // SQLite evaluates every SET against the row as it was, so each CASE sees the old payment state.
    // A paid order becomes unpaid for the new items only: paid_cents keeps what was already paid. An
    // unpaid order's gateway reference is dropped (the caller has closed it), so the next Pay creates
    // one for the new total. A ticket the kitchen was working on goes back to "preparing".
    env.DB.prepare(
      "UPDATE orders SET " +
        `paid_cents = CASE WHEN ${ROW_PAID_SQL} THEN total_cents ELSE paid_cents END, ` +
        `payment_status = CASE WHEN ${ROW_PAID_SQL} THEN 'unpaid' ELSE payment_status END, ` +
        `paid_at = CASE WHEN ${ROW_PAID_SQL} THEN NULL ELSE paid_at END, ` +
        `payment_ref = CASE WHEN ${ROW_PAID_SQL} THEN payment_ref ELSE NULL END, ` +
        "total_cents = total_cents + ?, add_round = add_round + 1, items_added = 1, " +
        "status = CASE WHEN status IN ('preparing', 'ready') THEN 'preparing' ELSE status END, updated_at = ? " +
        `WHERE id = ? AND cafe_id = ? AND EXISTS (${mine})`
    ).bind(p.addedCents, p.now, p.orderId, p.cafeId, p.orderId, p.key, p.lease),
  ];
}
