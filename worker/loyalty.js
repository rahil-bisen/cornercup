// Stamp-card loyalty (#11) and win-back offers (#12). Everything here is scoped to one café: a phone
// number is a separate member in every café, and every query carries the café id.
//
// Privacy rules for this file: a phone number is never logged, never put in a URL except the owner's own
// wa.me link, and never sent back to a guest. Guests only ever get their own stamp count.
//
// The ledger: a paid order earns an 'earn' row (stamps, remaining). Using a reward writes a 'redeem' row
// that spends the oldest unexpired stamps first and records which rows it spent (detail), so a refund
// can put them back. Both are unique per order, so a repeated payment confirmation changes nothing.
import { cafeDay } from "./orders.js";

const DAY_MS = 86_400_000;
const PAID = "(o.payment_status = 'confirmed' OR (o.payment_status = 'counter' AND o.paid_at IS NOT NULL))";
// A visit: a paid order that was not cancelled.
const VISIT = `${PAID} AND o.status != 'cancelled'`;

export const DEFAULT_WINBACK_TEXT = "We miss you! Show this message for ₹{amount} off your next order";
export const WINBACK_CODE_DAYS = 14;
export const MAX_WINBACK_ROWS = 100;

function clampInt(value, min, max, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

/* ------------------------------------------------------------------ pure */

// A settings row (or none) → the settings, with every default from the spec.
export function loyaltySettings(row) {
  const r = row || {};
  let categories = [];
  try {
    const parsed = JSON.parse(r.categories || "[]");
    if (Array.isArray(parsed)) categories = parsed.filter((c) => typeof c === "string" && c).slice(0, 50);
  } catch {
    categories = [];
  }
  return {
    enabled: Boolean(r.enabled),
    stampsNeeded: clampInt(r.stamps_needed, 2, 50, 10),
    categories, // empty = every category earns
    perItem: Boolean(r.per_item),
    rewardType: r.reward_type === "amount" ? "amount" : "item",
    rewardItemId: r.reward_item_id == null ? null : Number(r.reward_item_id),
    rewardAmountCents: clampInt(r.reward_amount_cents, 100, 100000, 10000),
    expiryMonths: clampInt(r.expiry_months, 1, 60, 12),
    winbackEnabled: Boolean(r.winback_enabled),
    winbackDays: clampInt(r.winback_days, 7, 365, 30),
    winbackText: String(r.winback_text || "").trim() || DEFAULT_WINBACK_TEXT,
    winbackAmountCents: clampInt(r.winback_amount_cents, 100, 100000, 3000),
    winbackCooldownDays: clampInt(r.winback_cooldown_days, 1, 365, 60),
  };
}

// The owner's settings form → validated column values, or { error }.
export function parseLoyaltyForm(body) {
  const b = body || {};
  const int = (value, min, max, label) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  const rupees = (value, label) => int(value, 1, 1000, label) * 100;
  try {
    const categories = Array.isArray(b.categories) ? b.categories.filter((c) => typeof c === "string" && c).slice(0, 50) : [];
    const rewardType = b.rewardType === "amount" ? "amount" : "item";
    const rewardItemId = b.rewardItemId == null || b.rewardItemId === "" ? null : int(b.rewardItemId, 1, Number.MAX_SAFE_INTEGER, "Reward item");
    const text = String(b.winbackText || "").replace(/\s+/g, " ").trim().slice(0, 300);
    const values = {
      enabled: b.enabled ? 1 : 0,
      stamps_needed: int(b.stampsNeeded, 2, 50, "Stamps needed"),
      categories: JSON.stringify(categories),
      per_item: b.perItem ? 1 : 0,
      reward_type: rewardType,
      reward_item_id: rewardItemId,
      reward_amount_cents: rupees(b.rewardAmountRupees, "Reward amount"),
      expiry_months: int(b.expiryMonths, 1, 60, "Stamp expiry"),
      winback_enabled: b.winbackEnabled ? 1 : 0,
      winback_days: int(b.winbackDays, 7, 365, "Inactive days"),
      winback_text: text === DEFAULT_WINBACK_TEXT ? "" : text,
      winback_amount_cents: rupees(b.winbackAmountRupees, "Offer amount"),
      winback_cooldown_days: int(b.winbackCooldownDays, 1, 365, "Cooldown"),
    };
    if (values.enabled && rewardType === "item" && !rewardItemId) throw new Error("Choose the free item for a full card.");
    return { values };
  } catch (err) {
    return { error: err.message };
  }
}

// How many stamps a paid order earns. Lines priced at zero or below (a reward, a discount) never earn.
// lines: [{ qty, priceCents, category }]
export function stampsForOrder(settings, lines) {
  const earning = (lines || []).filter(
    (line) => Number(line.priceCents) > 0 && (settings.categories.length === 0 || settings.categories.includes(line.category))
  );
  if (earning.length === 0) return 0;
  return settings.perItem ? earning.reduce((sum, line) => sum + Number(line.qty || 0), 0) : 1;
}

// Why a reward can't be used now, or null. recent: this member's reward orders, newest first,
// as { status, paid, businessDate }. The order being placed is never in it, so the order that completes
// a card can't also spend it: its stamps only arrive once it is paid.
export function rewardRefusal({ settings, balance, recent = [], today }) {
  if (!settings.enabled) return "off";
  if (balance < settings.stampsNeeded) return "stamps";
  for (const order of recent) {
    if (order.status === "cancelled") continue;
    if (!order.paid) return "pending"; // one reward in flight at a time
    if (order.businessDate === today) return "today"; // at most one redemption per day
  }
  return null;
}

export const REWARD_REFUSALS = {
  off: "Loyalty rewards aren't available right now.",
  stamps: "You don't have enough stamps for a reward yet.",
  pending: "You already have a reward on an order that isn't paid yet.",
  today: "You've already used a reward today. Come back tomorrow!",
  item: "Today's free item isn't available right now. Please ask our staff.",
};

// Which stamps a reward spends: the oldest first. earns: [{ id, remaining }] oldest first.
export function planConsume(earns, needed) {
  const plan = [];
  let left = needed;
  for (const earn of earns) {
    if (left <= 0) break;
    const take = Math.min(Number(earn.remaining) || 0, left);
    if (take > 0) {
      plan.push([earn.id, take]);
      left -= take;
    }
  }
  return plan;
}

// The win-back list: opted-in members with at least two visits, none in the last `days`, and no
// win-back message within the cooldown. rows: [{ customerId, optIn, visits, lastVisit, lastWinbackAt }]
export function selectWinback(rows, { now, days, cooldownDays }) {
  const nowMs = Date.parse(now);
  return (rows || [])
    .filter(
      (row) =>
        Boolean(row.optIn) &&
        Number(row.visits) >= 2 &&
        Date.parse(row.lastVisit) <= nowMs - days * DAY_MS &&
        (!row.lastWinbackAt || Date.parse(row.lastWinbackAt) <= nowMs - cooldownDays * DAY_MS)
    )
    .sort((a, b) => Date.parse(b.lastVisit) - Date.parse(a.lastVisit));
}

// Why a win-back code can't be used, or null. A code only works after it was sent, until it expires,
// and once.
export function codeRefusal(row, nowIso) {
  if (!row || !row.sent_at) return "unknown";
  if (row.used_at) return "used";
  if (!row.expires_at || row.expires_at <= nowIso) return "expired";
  return null;
}

export const CODE_REFUSALS = {
  off: "Offer codes aren't available right now.",
  unknown: "That code isn't valid.",
  used: "That code has already been used.",
  expired: "That code has expired.",
  small: "Add a little more to your order to use this offer.",
};

// No 0/O, 1/I/L: a code is read off a phone screen and typed by hand.
const CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

// "CQ4KX9" (stored), shown as "CQ-4KX9".
export function newWinbackCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  return `CQ${[...random(4)].map((byte) => CODE_CHARS[byte % CODE_CHARS.length]).join("")}`;
}

export function formatCode(code) {
  return String(code).startsWith("CQ") ? `CQ-${String(code).slice(2)}` : String(code);
}

// "9876543210" → "98xxxxxx10"
export function maskPhone(phone) {
  const digits = String(phone || "");
  return digits.length === 10 ? `${digits.slice(0, 2)}xxxxxx${digits.slice(-2)}` : "";
}

export function rupees(cents) {
  const value = Number(cents) / 100;
  return `₹${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

export function winbackMessage({ cafeName, text, amountCents, favourite, code }) {
  return [
    `Hi from ${cafeName}!`,
    `${text.replaceAll("{amount}", String(Number(amountCents) / 100))}.`.replace(/\.\.$/, "."),
    favourite ? `Your favourite ${favourite} is waiting.` : null,
    `Code: ${formatCode(code)} (valid ${WINBACK_CODE_DAYS} days).`,
    "Reply STOP to opt out.",
  ]
    .filter(Boolean)
    .join(" ");
}

// How a win-back message leaves. "manual": the owner sends it from their own WhatsApp through a wa.me
// link. A WhatsApp Business API provider can be added here later with the same shape.
export const WINBACK_PROVIDERS = {
  manual: ({ phone, text }) => ({ sent: false, link: `https://wa.me/91${phone}?text=${encodeURIComponent(text)}` }),
};

export function sendWinBack({ provider = "manual", phone, text }) {
  const send = WINBACK_PROVIDERS[provider];
  if (!send) throw new Error(`Unknown win-back provider: ${provider}`);
  return send({ phone, text });
}

function addMonths(iso, months) {
  const date = new Date(iso);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString();
}

// The café-local first of this month, as a UTC instant.
export function cafeMonthStart(nowMs, tzOffsetMin) {
  const offset = (Number.isFinite(Number(tzOffsetMin)) ? Number(tzOffsetMin) : 330) * 60_000;
  const local = new Date(nowMs + offset);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - offset).toISOString();
}

/* -------------------------------------------------------------- database */

export async function readLoyaltySettings(env, cafeId) {
  const row = await env.DB.prepare("SELECT * FROM loyalty_settings WHERE cafe_id = ?").bind(cafeId).first();
  return loyaltySettings(row);
}

export async function saveLoyaltySettings(env, cafeId, values, now) {
  const columns = Object.keys(values);
  await env.DB.prepare(
    `INSERT INTO loyalty_settings (cafe_id, ${columns.join(", ")}, updated_at) VALUES (?, ${columns.map(() => "?").join(", ")}, ?) ` +
      `ON CONFLICT(cafe_id) DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(", ")}, updated_at = excluded.updated_at`
  )
    .bind(cafeId, ...columns.map((c) => values[c]), now)
    .run();
}

// The full card's reward, as the guest sees it: "free Cappuccino" or "₹50 off".
export async function rewardInfo(env, cafeId, settings) {
  if (settings.rewardType === "amount") {
    return { type: "amount", label: `${rupees(settings.rewardAmountCents)} off`, amountCents: settings.rewardAmountCents };
  }
  const item = settings.rewardItemId
    ? await env.DB.prepare("SELECT id, name, emoji, price_cents, available, serve_instantly FROM menu_items WHERE id = ? AND cafe_id = ?")
        .bind(settings.rewardItemId, cafeId)
        .first()
    : null;
  if (!item) return { type: "item", label: null, item: null };
  return { type: "item", label: `free ${item.name}`, name: item.name, item };
}

export async function findCustomer(env, cafeId, phone) {
  return env.DB.prepare("SELECT * FROM customers WHERE cafe_id = ? AND phone = ?").bind(cafeId, phone).first();
}

export async function ensureCustomer(env, cafeId, phone, now) {
  await env.DB.prepare("INSERT OR IGNORE INTO customers (cafe_id, phone, created_at) VALUES (?, ?, ?)").bind(cafeId, phone, now).run();
  const row = await findCustomer(env, cafeId, phone);
  return row ? row.id : null;
}

// Links an order to a member (first link wins). Used when the number only arrives at payment time.
export async function linkOrderCustomer(env, cafeId, orderId, customerId, now) {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO order_customer (order_id, cafe_id, customer_id, reward, created_at) " +
      "SELECT ?, ?, ?, NULL, ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND cafe_id = ?)"
  )
    .bind(orderId, cafeId, customerId, now, orderId, cafeId)
    .run();
}

export async function stampBalance(env, cafeId, customerId, now) {
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(remaining), 0) AS n FROM stamp_events WHERE cafe_id = ? AND customer_id = ? AND kind = 'earn' " +
      "AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)"
  )
    .bind(cafeId, customerId, now)
    .first();
  return Number(row && row.n) || 0;
}

async function recentRewards(env, cafeId, customerId) {
  const { results } = await env.DB.prepare(
    `SELECT o.status, ${PAID} AS paid, o.business_date FROM order_customer oc JOIN orders o ON o.id = oc.order_id AND o.cafe_id = oc.cafe_id ` +
      "WHERE oc.cafe_id = ? AND oc.customer_id = ? AND oc.reward IS NOT NULL ORDER BY o.created_at DESC LIMIT 20"
  )
    .bind(cafeId, customerId)
    .all();
  return (results || []).map((r) => ({ status: r.status, paid: Boolean(r.paid), businessDate: r.business_date }));
}

async function offerOnFile(env, cafeId, customerId, now) {
  return env.DB.prepare(
    "SELECT * FROM winback_codes WHERE cafe_id = ? AND customer_id = ? AND sent_at IS NOT NULL AND used_at IS NULL AND expires_at > ? " +
      "ORDER BY sent_at DESC LIMIT 1"
  )
    .bind(cafeId, customerId, now)
    .first();
}

// What a guest's own device may see about its number: the stamp count, what a full card gives,
// whether the reward can be used now, and whether a win-back offer is waiting. Never the number.
export async function loyaltyCard(env, cafeId, phone, { now, tzOffsetMin }) {
  const settings = await readLoyaltySettings(env, cafeId);
  if (!settings.enabled && !settings.winbackEnabled) return { enabled: false };
  const customer = await findCustomer(env, cafeId, phone);
  const reward = settings.enabled ? await rewardInfo(env, cafeId, settings) : null;
  const stamps = customer ? await stampBalance(env, cafeId, customer.id, now) : 0;
  let refusal = "stamps";
  if (settings.enabled && customer) {
    refusal = rewardRefusal({
      settings,
      balance: stamps,
      recent: await recentRewards(env, cafeId, customer.id),
      today: cafeDay(Date.parse(now), tzOffsetMin).businessDate,
    });
    if (!refusal && reward.type === "item" && !(reward.item && reward.item.available)) refusal = "item";
  }
  const offer = settings.winbackEnabled && customer ? await offerOnFile(env, cafeId, customer.id, now) : null;
  return {
    enabled: settings.enabled,
    stamps,
    needed: settings.stampsNeeded,
    expiryMonths: settings.expiryMonths,
    reward: reward && reward.label ? { type: reward.type, label: reward.label, ...(reward.amountCents ? { amountCents: reward.amountCents } : {}) } : null,
    canRedeem: settings.enabled && !refusal,
    refusal: refusal && settings.enabled ? REWARD_REFUSALS[refusal] : null,
    offer: offer ? { amountCents: offer.amount_cents } : null,
    optedIn: Boolean(customer && customer.opt_in),
  };
}

// Validates a typed win-back code for the cart. Same checks the order does again.
export async function checkCode(env, cafeId, rawCode, now) {
  const settings = await readLoyaltySettings(env, cafeId);
  if (!settings.winbackEnabled) return { error: CODE_REFUSALS.off };
  const code = String(rawCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const row = code ? await env.DB.prepare("SELECT * FROM winback_codes WHERE cafe_id = ? AND code = ?").bind(cafeId, code).first() : null;
  const refusal = codeRefusal(row, now);
  if (refusal) return { error: CODE_REFUSALS[refusal] };
  return { code: formatCode(row.code), amountCents: row.amount_cents };
}

// Checkout: re-checks everything the cart showed and turns it into order lines. Returns { error } or
// { customerId, reward, codeId, optIn, lines }. The reward-per-day and single-use rules are checked
// again inside the order's own transaction (checkoutLoyaltyStatements), so two tabs can't both win.
export async function prepareCheckoutLoyalty(env, cafeId, loyalty, { subtotalCents, now, tzOffsetMin }) {
  const settings = await readLoyaltySettings(env, cafeId);
  const out = { customerId: null, reward: null, codeId: null, optIn: false, lines: [] };
  if (loyalty.phone && (settings.enabled || settings.winbackEnabled)) {
    out.customerId = await ensureCustomer(env, cafeId, loyalty.phone, now);
    out.optIn = Boolean(loyalty.optIn && settings.winbackEnabled);
  }

  if (loyalty.reward) {
    if (!settings.enabled || !out.customerId) return { error: REWARD_REFUSALS.off };
    const reward = await rewardInfo(env, cafeId, settings);
    const refusal = rewardRefusal({
      settings,
      balance: await stampBalance(env, cafeId, out.customerId, now),
      recent: await recentRewards(env, cafeId, out.customerId),
      today: cafeDay(Date.parse(now), tzOffsetMin).businessDate,
    });
    if (refusal) return { error: REWARD_REFUSALS[refusal] };
    if (reward.type === "item") {
      if (!reward.item || !reward.item.available) return { error: REWARD_REFUSALS.item };
      out.lines.push({
        menuItemId: reward.item.id,
        name: `${reward.item.name} (loyalty reward)`,
        emoji: reward.item.emoji || "🎁",
        priceCents: 0,
        qty: 1,
        note: "",
        serveInstantly: Boolean(reward.item.serve_instantly),
      });
    } else {
      // A ₹X-off reward never takes the bill below ₹1: online payments need an amount.
      const off = Math.min(reward.amountCents, subtotalCents - 100);
      if (off <= 0) return { error: "Add a little more to your order to use your reward." };
      out.lines.push({ menuItemId: null, name: "Loyalty reward", emoji: "🎁", priceCents: -off, qty: 1, note: "", serveInstantly: true });
    }
    out.reward = reward.type;
  }

  if (loyalty.code || loyalty.offer) {
    if (!settings.winbackEnabled) return { error: CODE_REFUSALS.off };
    let row = null;
    if (loyalty.code) {
      row = await env.DB.prepare("SELECT * FROM winback_codes WHERE cafe_id = ? AND code = ?").bind(cafeId, loyalty.code).first();
    } else if (out.customerId) {
      row = await offerOnFile(env, cafeId, out.customerId, now);
    }
    const refusal = codeRefusal(row, now);
    if (refusal) return { error: CODE_REFUSALS[refusal] };
    const off = Math.min(row.amount_cents, subtotalCents - 100);
    if (off <= 0) return { error: CODE_REFUSALS.small };
    out.lines.push({ menuItemId: null, name: `Offer ${formatCode(row.code)}`, emoji: "🎁", priceCents: -off, qty: 1, note: "", serveInstantly: true });
    out.codeId = row.id;
  }
  return out;
}

// The loyalty part of the order transaction. Each write is guarded like the order's item lines (only
// for the order this batch wrote); the two tx_guard rows abort the whole order if, between the check
// and the write, another order took the day's reward or the same code.
export function checkoutLoyaltyStatements(env, p) {
  const own = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND cafe_id = ? AND idempotency_key = ? AND fingerprint = ?)";
  const ownBinds = [p.orderId, p.cafeId, p.key, p.fingerprint];
  const out = [];
  if (p.customerId) {
    out.push(
      env.DB.prepare(
        `INSERT INTO order_customer (order_id, cafe_id, customer_id, reward, created_at) SELECT ?, ?, ?, ?, ? WHERE ${own}`
      ).bind(p.orderId, p.cafeId, p.customerId, p.reward || null, p.now, ...ownBinds)
    );
    if (p.optIn) {
      out.push(
        env.DB.prepare(
          `UPDATE customers SET opt_in = 1, opt_in_at = ?, opt_out_at = NULL WHERE id = ? AND cafe_id = ? AND opt_in = 0 AND ${own}`
        ).bind(p.now, p.customerId, p.cafeId, ...ownBinds)
      );
    }
    if (p.reward) {
      out.push(
        env.DB.prepare(
          "INSERT INTO tx_guard (ok) SELECT 0 WHERE EXISTS (SELECT 1 FROM order_customer oc JOIN orders o ON o.id = oc.order_id " +
            "WHERE oc.cafe_id = ? AND oc.customer_id = ? AND oc.reward IS NOT NULL AND oc.order_id != ? AND o.status != 'cancelled' " +
            `AND (o.business_date = ? OR NOT ${PAID}))`
        ).bind(p.cafeId, p.customerId, p.orderId, p.businessDate)
      );
    }
  }
  if (p.codeId) {
    out.push(
      env.DB.prepare(
        "UPDATE winback_codes SET used_at = ?, used_order_id = ? WHERE id = ? AND cafe_id = ? AND used_at IS NULL " +
          `AND sent_at IS NOT NULL AND expires_at > ? AND ${own}`
      ).bind(p.now, p.orderId, p.codeId, p.cafeId, p.now, ...ownBinds),
      env.DB.prepare(
        `INSERT INTO tx_guard (ok) SELECT 0 WHERE ${own} AND NOT EXISTS (SELECT 1 FROM winback_codes WHERE id = ? AND used_order_id = ?)`
      ).bind(...ownBinds, p.codeId, p.orderId)
    );
  }
  return out;
}

export function isLoyaltyGuardFailure(err) {
  return /CHECK constraint failed/i.test(String((err && err.message) || err || ""));
}

// Brings an order's stamps in line with its state. Paid and not cancelled: spend its reward (if any),
// then earn. Anything else (unpaid again, cancelled, refunded): take its stamps back and return what
// its reward spent. Cancelled also frees its win-back code. Safe to call any number of times.
export async function syncOrderLoyalty(env, cafeId, orderId, now = new Date().toISOString()) {
  const order = await env.DB.prepare(
    `SELECT o.status, ${PAID} AS paid, oc.customer_id, oc.reward FROM orders o ` +
      "LEFT JOIN order_customer oc ON oc.order_id = o.id AND oc.cafe_id = o.cafe_id WHERE o.id = ? AND o.cafe_id = ?"
  )
    .bind(orderId, cafeId)
    .first();
  if (!order) return;
  if (order.status === "cancelled") {
    await env.DB.prepare("UPDATE winback_codes SET used_at = NULL, used_order_id = NULL WHERE cafe_id = ? AND used_order_id = ?")
      .bind(cafeId, orderId)
      .run();
  }
  if (!order.customer_id) return;
  if (order.paid && order.status !== "cancelled") await awardOrder(env, cafeId, orderId, order, now);
  else await revokeOrder(env, cafeId, orderId, now);
}

async function awardOrder(env, cafeId, orderId, order, now) {
  const settings = await readLoyaltySettings(env, cafeId);
  if (order.reward) await redeemReward(env, cafeId, orderId, order.customer_id, settings.stampsNeeded, now);
  if (!settings.enabled) return;

  // Paid again after a refund: its earn comes back as it was.
  const back = await env.DB.prepare(
    "UPDATE stamp_events SET revoked_at = NULL, remaining = stamps WHERE cafe_id = ? AND order_id = ? AND kind = 'earn' AND revoked_at IS NOT NULL"
  )
    .bind(cafeId, orderId)
    .run();
  if (Number(back.meta && back.meta.changes)) return;

  const { results: lines } = await env.DB.prepare(
    "SELECT oi.qty, oi.price_cents, mi.category FROM order_items oi LEFT JOIN menu_items mi ON mi.id = oi.menu_item_id AND mi.cafe_id = ? WHERE oi.order_id = ?"
  )
    .bind(cafeId, orderId)
    .all();
  const stamps = stampsForOrder(
    settings,
    (lines || []).map((l) => ({ qty: l.qty, priceCents: l.price_cents, category: l.category }))
  );
  if (stamps <= 0) return;
  await env.DB.prepare(
    "INSERT OR IGNORE INTO stamp_events (cafe_id, customer_id, order_id, kind, stamps, remaining, created_at, expires_at) VALUES (?, ?, ?, 'earn', ?, ?, ?, ?)"
  )
    .bind(cafeId, order.customer_id, orderId, stamps, stamps, now, addMonths(now, settings.expiryMonths))
    .run();
}

async function redeemReward(env, cafeId, orderId, customerId, needed, now) {
  const inserted = await env.DB.prepare(
    "INSERT OR IGNORE INTO stamp_events (cafe_id, customer_id, order_id, kind, stamps, remaining, created_at) VALUES (?, ?, ?, 'redeem', ?, 0, ?)"
  )
    .bind(cafeId, customerId, orderId, needed, now)
    .run();
  let spend = Number(inserted.meta && inserted.meta.changes) === 1;
  if (!spend) {
    const again = await env.DB.prepare(
      "UPDATE stamp_events SET revoked_at = NULL WHERE cafe_id = ? AND order_id = ? AND kind = 'redeem' AND revoked_at IS NOT NULL"
    )
      .bind(cafeId, orderId)
      .run();
    spend = Number(again.meta && again.meta.changes) === 1;
  }
  if (!spend) return; // already spent

  const { results: earns } = await env.DB.prepare(
    "SELECT id, remaining FROM stamp_events WHERE cafe_id = ? AND customer_id = ? AND kind = 'earn' AND revoked_at IS NULL " +
      "AND remaining > 0 AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at ASC, id ASC"
  )
    .bind(cafeId, customerId, now)
    .all();
  const plan = planConsume(earns || [], needed);
  await env.DB.batch([
    ...plan.map(([id, take]) =>
      env.DB.prepare("UPDATE stamp_events SET remaining = MAX(0, remaining - ?) WHERE id = ? AND cafe_id = ?").bind(take, id, cafeId)
    ),
    env.DB.prepare("UPDATE stamp_events SET detail = ? WHERE cafe_id = ? AND order_id = ? AND kind = 'redeem'").bind(
      JSON.stringify(plan),
      cafeId,
      orderId
    ),
  ]);
}

async function revokeOrder(env, cafeId, orderId, now) {
  await env.DB.prepare(
    "UPDATE stamp_events SET revoked_at = ?, remaining = 0 WHERE cafe_id = ? AND order_id = ? AND kind = 'earn' AND revoked_at IS NULL"
  )
    .bind(now, cafeId, orderId)
    .run();
  const redeem = await env.DB.prepare(
    "SELECT id, detail FROM stamp_events WHERE cafe_id = ? AND order_id = ? AND kind = 'redeem' AND revoked_at IS NULL"
  )
    .bind(cafeId, orderId)
    .first();
  if (!redeem) return;
  const undone = await env.DB.prepare("UPDATE stamp_events SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now, redeem.id).run();
  if (Number(undone.meta && undone.meta.changes) !== 1) return;
  let plan = [];
  try {
    plan = JSON.parse(redeem.detail || "[]");
  } catch {
    plan = [];
  }
  if (!plan.length) return;
  await env.DB.batch(
    plan.map(([id, take]) =>
      env.DB.prepare("UPDATE stamp_events SET remaining = remaining + ? WHERE id = ? AND cafe_id = ? AND revoked_at IS NULL").bind(
        take,
        id,
        cafeId
      )
    )
  );
}

// The paid screen's line: stamps this order earned, the card now, and what a full card gives.
export async function orderLoyalty(env, cafeId, orderId, now) {
  const link = await env.DB.prepare("SELECT customer_id, reward FROM order_customer WHERE order_id = ? AND cafe_id = ?")
    .bind(orderId, cafeId)
    .first();
  if (!link) return null;
  const settings = await readLoyaltySettings(env, cafeId);
  if (!settings.enabled) return null;
  const earned = await env.DB.prepare(
    "SELECT stamps FROM stamp_events WHERE cafe_id = ? AND order_id = ? AND kind = 'earn' AND revoked_at IS NULL"
  )
    .bind(cafeId, orderId)
    .first();
  const reward = await rewardInfo(env, cafeId, settings);
  return {
    earned: earned ? Number(earned.stamps) : 0,
    stamps: await stampBalance(env, cafeId, link.customer_id, now),
    needed: settings.stampsNeeded,
    rewardLabel: reward.label,
    rewardUsed: Boolean(link.reward),
  };
}

/* ----------------------------------------------------------------- owner */

export async function loyaltyOverview(env, cafeId, { now, tzOffsetMin }) {
  const settings = await readLoyaltySettings(env, cafeId);
  const monthStart = cafeMonthStart(Date.parse(now), tzOffsetMin);
  const [menu, members, month, customers] = await env.DB.batch([
    env.DB.prepare("SELECT id, name, category FROM menu_items WHERE cafe_id = ? ORDER BY sort, name").bind(cafeId),
    env.DB.prepare("SELECT COUNT(*) AS n FROM customers WHERE cafe_id = ?").bind(cafeId),
    env.DB.prepare(
      "SELECT COALESCE(SUM(CASE WHEN kind = 'earn' THEN stamps END), 0) AS stamps, COALESCE(SUM(CASE WHEN kind = 'redeem' THEN 1 END), 0) AS rewards " +
        "FROM stamp_events WHERE cafe_id = ? AND revoked_at IS NULL AND created_at >= ?"
    ).bind(cafeId, monthStart),
    env.DB.prepare(
      "SELECT c.id, c.phone, c.opt_in, " +
        `(SELECT COUNT(*) FROM order_customer oc JOIN orders o ON o.id = oc.order_id WHERE oc.customer_id = c.id AND ${VISIT}) AS visits, ` +
        `(SELECT MAX(o.created_at) FROM order_customer oc JOIN orders o ON o.id = oc.order_id WHERE oc.customer_id = c.id AND ${VISIT}) AS last_visit, ` +
        "(SELECT COALESCE(SUM(remaining), 0) FROM stamp_events s WHERE s.customer_id = c.id AND s.cafe_id = c.cafe_id AND s.kind = 'earn' " +
        "AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?)) AS stamps " +
        "FROM customers c WHERE c.cafe_id = ? ORDER BY last_visit IS NULL, last_visit DESC LIMIT 200"
    ).bind(now, cafeId),
  ]);
  const items = menu.results || [];
  return {
    settings,
    categories: [...new Set(items.map((i) => i.category))],
    items: items.map((i) => ({ id: i.id, name: i.name })),
    stats: {
      members: Number(members.results[0].n) || 0,
      stampsThisMonth: Number(month.results[0].stamps) || 0,
      rewardsThisMonth: Number(month.results[0].rewards) || 0,
    },
    customers: (customers.results || []).map((c) => ({
      id: c.id,
      phone: maskPhone(c.phone),
      visits: Number(c.visits) || 0,
      stamps: Number(c.stamps) || 0,
      lastVisit: c.last_visit || null,
      optedIn: Boolean(c.opt_in),
    })),
  };
}

export async function optOutCustomer(env, cafeId, customerId, now) {
  const result = await env.DB.prepare("UPDATE customers SET opt_in = 0, opt_out_at = ? WHERE id = ? AND cafe_id = ?")
    .bind(now, customerId, cafeId)
    .run();
  await env.DB.prepare("DELETE FROM winback_codes WHERE cafe_id = ? AND customer_id = ? AND sent_at IS NULL").bind(cafeId, customerId).run();
  return Number(result.meta && result.meta.changes) === 1;
}

// A deletion request: the number, its links to orders, its stamps and its offers. The orders themselves
// stay (they are the café's accounts), no longer tied to anyone.
export async function deleteCustomer(env, cafeId, customerId) {
  const results = await env.DB.batch([
    env.DB.prepare("DELETE FROM stamp_events WHERE cafe_id = ? AND customer_id = ?").bind(cafeId, customerId),
    env.DB.prepare("DELETE FROM winback_codes WHERE cafe_id = ? AND customer_id = ?").bind(cafeId, customerId),
    env.DB.prepare("DELETE FROM order_customer WHERE cafe_id = ? AND customer_id = ?").bind(cafeId, customerId),
    env.DB.prepare("DELETE FROM customers WHERE cafe_id = ? AND id = ?").bind(cafeId, customerId),
  ]);
  return Number(results[3] && results[3].meta && results[3].meta.changes) === 1;
}

// Builds (or refreshes) today's win-back list: one unsent code per member on it, and none for anyone
// who has dropped off it. Run by the daily cron and whenever the owner opens the page.
export async function buildWinbackList(env, cafe, now) {
  const cafeId = cafe.id;
  const settings = await readLoyaltySettings(env, cafeId);
  if (!settings.winbackEnabled) {
    await env.DB.prepare("DELETE FROM winback_codes WHERE cafe_id = ? AND sent_at IS NULL").bind(cafeId).run();
    return { settings, rows: [] };
  }
  const { results } = await env.DB.prepare(
    "SELECT c.id, c.phone, c.opt_in, c.last_winback_at, COUNT(*) AS visits, MAX(o.created_at) AS last_visit " +
      "FROM customers c JOIN order_customer oc ON oc.customer_id = c.id AND oc.cafe_id = c.cafe_id JOIN orders o ON o.id = oc.order_id " +
      `WHERE c.cafe_id = ? AND ${VISIT} GROUP BY c.id`
  )
    .bind(cafeId)
    .all();
  const byId = new Map((results || []).map((r) => [r.id, r]));
  const picked = selectWinback(
    (results || []).map((r) => ({ customerId: r.id, optIn: r.opt_in, visits: r.visits, lastVisit: r.last_visit, lastWinbackAt: r.last_winback_at })),
    { now, days: settings.winbackDays, cooldownDays: settings.winbackCooldownDays }
  ).slice(0, MAX_WINBACK_ROWS);
  const keep = new Set(picked.map((p) => p.customerId));

  const { results: unsent } = await env.DB.prepare("SELECT id, customer_id, code FROM winback_codes WHERE cafe_id = ? AND sent_at IS NULL")
    .bind(cafeId)
    .all();
  const codeFor = new Map();
  const stale = [];
  for (const row of unsent || []) {
    if (keep.has(row.customer_id) && !codeFor.has(row.customer_id)) codeFor.set(row.customer_id, row);
    else stale.push(row.id);
  }
  const writes = stale.map((id) => env.DB.prepare("DELETE FROM winback_codes WHERE id = ? AND cafe_id = ? AND sent_at IS NULL").bind(id, cafeId));
  writes.push(
    env.DB.prepare("UPDATE winback_codes SET amount_cents = ? WHERE cafe_id = ? AND sent_at IS NULL").bind(settings.winbackAmountCents, cafeId)
  );
  await env.DB.batch(writes);

  for (const p of picked) {
    if (codeFor.has(p.customerId)) continue;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = newWinbackCode();
      const made = await env.DB.prepare(
        "INSERT OR IGNORE INTO winback_codes (cafe_id, customer_id, code, amount_cents, created_at) VALUES (?, ?, ?, ?, ?)"
      )
        .bind(cafeId, p.customerId, code, settings.winbackAmountCents, now)
        .run();
      if (Number(made.meta && made.meta.changes) === 1) {
        const row = await env.DB.prepare("SELECT id, customer_id, code FROM winback_codes WHERE cafe_id = ? AND code = ?").bind(cafeId, code).first();
        codeFor.set(p.customerId, row);
        break;
      }
    }
  }

  // Favourite item per member: the paid item they ordered most.
  const { results: favRows } = await env.DB.prepare(
    "SELECT oc.customer_id, oi.name, SUM(oi.qty) AS qty FROM order_customer oc JOIN orders o ON o.id = oc.order_id " +
      `JOIN order_items oi ON oi.order_id = o.id WHERE oc.cafe_id = ? AND ${VISIT} AND oi.price_cents > 0 ` +
      "GROUP BY oc.customer_id, oi.name ORDER BY qty DESC, oi.name ASC"
  )
    .bind(cafeId)
    .all();
  const favourite = new Map();
  for (const row of favRows || []) if (!favourite.has(row.customer_id)) favourite.set(row.customer_id, row.name);

  const rows = picked
    .filter((p) => codeFor.has(p.customerId))
    .map((p) => {
      const member = byId.get(p.customerId);
      const code = codeFor.get(p.customerId);
      const text = winbackMessage({
        cafeName: cafe.name,
        text: settings.winbackText,
        amountCents: settings.winbackAmountCents,
        favourite: favourite.get(p.customerId) || null,
        code: code.code,
      });
      return {
        codeId: code.id,
        customerId: p.customerId,
        phone: maskPhone(member.phone),
        lastVisit: member.last_visit,
        visits: Number(member.visits),
        favourite: favourite.get(p.customerId) || null,
        code: formatCode(code.code),
        // The one place a full number leaves the server: the owner's own WhatsApp link.
        waLink: sendWinBack({ provider: "manual", phone: member.phone, text }).link,
      };
    });
  return { settings, rows };
}

// "Send on WhatsApp" was clicked: the code starts its 14 days and the member's cooldown starts today.
export async function markWinbackSent(env, cafeId, codeId, now) {
  const row = await env.DB.prepare(
    "SELECT w.id, w.customer_id, c.opt_in FROM winback_codes w JOIN customers c ON c.id = w.customer_id AND c.cafe_id = w.cafe_id WHERE w.id = ? AND w.cafe_id = ?"
  )
    .bind(codeId, cafeId)
    .first();
  if (!row) return { error: "not_found" };
  if (!row.opt_in) return { error: "opted_out" };
  const expires = new Date(Date.parse(now) + WINBACK_CODE_DAYS * DAY_MS).toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE winback_codes SET sent_at = ?, expires_at = ? WHERE id = ? AND cafe_id = ? AND sent_at IS NULL").bind(now, expires, codeId, cafeId),
    env.DB.prepare("UPDATE customers SET last_winback_at = ? WHERE id = ? AND cafe_id = ?").bind(now, row.customer_id, cafeId),
  ]);
  return { ok: true };
}

// Sent in the last 90 days, and how many of those came back and paid with the code.
export async function winbackStats(env, cafeId, now) {
  const since = new Date(Date.parse(now) - 90 * DAY_MS).toISOString();
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS sent, " +
      `COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM orders o WHERE o.id = w.used_order_id AND o.cafe_id = w.cafe_id AND ${VISIT}) THEN 1 ELSE 0 END), 0) AS came_back ` +
      "FROM winback_codes w WHERE w.cafe_id = ? AND w.sent_at >= ?"
  )
    .bind(cafeId, since)
    .first();
  const sent = Number(row && row.sent) || 0;
  const cameBack = Number(row && row.came_back) || 0;
  return { sent, cameBack, rate: sent ? Math.round((cameBack / sent) * 100) : 0 };
}

// The daily cron: refresh every café's list that has win-back switched on.
export async function winbackCron(env, now = new Date().toISOString()) {
  const { results } = await env.DB.prepare(
    "SELECT c.* FROM cafes c JOIN loyalty_settings l ON l.cafe_id = c.id WHERE l.winback_enabled = 1 AND c.archived_at IS NULL"
  ).all();
  for (const cafe of results || []) {
    try {
      await buildWinbackList(env, cafe, now);
    } catch (err) {
      console.error("Win-back list failed", { cafeId: cafe.id, error: err && err.message ? err.message : String(err) });
    }
  }
}
