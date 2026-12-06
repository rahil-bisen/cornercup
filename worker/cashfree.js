// Cashfree Payment Gateway: the pieces that need no database, so tests can call them directly.
// API version and endpoints follow Cashfree's PG API v2026-01-01 (docs read 2026-12-02).
// Secrets are read from env and never logged: failures log the path and HTTP status only.
import { constantTimeEqual } from "./session.js";

export const CASHFREE_API_VERSION = "2026-01-01";
export const CASHFREE_BASES = {
  sandbox: "https://sandbox.cashfree.com/pg",
  production: "https://api.cashfree.com/pg",
};
// A webhook older (or newer) than this is refused, so a captured request cannot be replayed later.
export const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;
export const CASHFREE_TIMEOUT_MS = 15 * 1000;
// How long a Cashfree checkout stays payable: the 24 hours after which an unpaid ticket is auto-cancelled.
// Without it Cashfree's long default applied, so an old UPI request could be paid after a cancellation.
export const CASHFREE_ORDER_TTL_MS = 24 * 60 * 60 * 1000;

export function cashfreeBase(env) {
  return Object.hasOwn(CASHFREE_BASES, env.CASHFREE_ENV) ? CASHFREE_BASES[env.CASHFREE_ENV] : null;
}

export function cashfreeConfigured(env) {
  return Boolean(env.CASHFREE_APP_ID && env.CASHFREE_SECRET_KEY && cashfreeBase(env));
}

export function cashfreeTestMode(env) {
  return env.CASHFREE_ENV === "sandbox";
}

// 1999 → "19.99". Integer arithmetic only: the amount never passes through a float multiply or divide.
export function rupees(cents) {
  const c = Number(cents);
  if (!Number.isSafeInteger(c) || c < 0) throw new Error("amount must be a whole number of paise");
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;
}

// The reverse, for amounts Cashfree sends back: 19.99 or "19.99" → 1999, 20 → 2000. Anything with more
// than two decimals, a sign or an exponent is not an amount we issued, so it returns null.
export function toPaise(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || "0").padEnd(2, "0"));
}

// A 10-digit Indian mobile number, with an optional +91, 91 or 0 in front. Returns the 10 digits or null.
export function indianMobile(value) {
  const digits = String(value || "").replace(/[\s-]/g, "").replace(/^(\+91|91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

// The create-order request. Online payment is UPI only, enforced here on the server twice over:
// payment_methods (the checkout's list) and payment_methods_filters (honoured when the payment is made).
// `ref` is the Cashfree order id (the ticket id, or "<id>-<round>" once items were added to it) and
// `amountCents` what is owed now; both default to the ticket's own id and total.
export function cashfreeOrderBody({ order, slug, phone, origin, ref = order.id, amountCents = order.total_cents, now = Date.now() }) {
  return {
    order_id: ref,
    // ISO 8601 without milliseconds, as in Cashfree's examples.
    order_expiry_time: new Date(now + CASHFREE_ORDER_TTL_MS).toISOString().replace(/\.\d{3}Z$/, "Z"),
    // A JSON number, as the API asks. Number("19.99") prints back as 19.99 exactly.
    order_amount: Number(rupees(amountCents)),
    order_currency: "INR",
    customer_details: {
      customer_id: `guest${String(order.id).replace(/[^A-Za-z0-9]/g, "")}`,
      customer_phone: phone,
    },
    order_meta: {
      // No tracking token here: it would reach Cashfree. Checkout opens as a modal or in-page QR, so the
      // guest normally never leaves the order page; after a redirect they reopen it from their order link.
      // The order's own status page (the table variant for a table order), never the menu.
      return_url: `${origin}/c/${slug}${order.table_id ? `/t/${order.table_id}` : ""}/order/${order.id}`,
      notify_url: `${origin}/api/cafes/${slug}/cashfree/webhook`,
      payment_methods: "upi",
      payment_methods_filters: { methods: { action: "ALLOW", values: ["upi"] } },
    },
    order_note: `Order ${order.id}`,
  };
}

// One authenticated call. Returns { ok, status, data }; data is the parsed body or null.
export async function cashfreeApi(env, path, { method = "GET", body, fetchImpl = fetch } = {}) {
  const base = cashfreeBase(env);
  try {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        "x-client-id": env.CASHFREE_APP_ID,
        "x-client-secret": env.CASHFREE_SECRET_KEY,
        "x-api-version": CASHFREE_API_VERSION,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(CASHFREE_TIMEOUT_MS),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      // Cashfree's own reason (never contains our keys), so a rejection can be diagnosed from the logs.
      console.error("Cashfree API call failed", {
        path,
        method,
        status: response.status,
        code: data && data.code,
        type: data && data.type,
        // Digit runs are masked: a rejection message can echo the guest's mobile number back.
        message: data && data.message ? String(data.message).replace(/\d{6,}/g, "[digits]").slice(0, 300) : null,
      });
    }
    return { ok: response.ok, status: response.status, data };
  } catch (err) {
    const timeout = err && (err.name === "TimeoutError" || err.name === "AbortError");
    console.error("Cashfree API call failed", { path, method, error: timeout ? "timeout" : String((err && err.message) || err) });
    return { ok: false, status: timeout ? 504 : 502, data: null };
  }
}

async function hmacBase64(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  let binary = "";
  for (const byte of mac) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// Cashfree signs timestamp + raw body (no separator) with the secret key: HMAC-SHA256, base64. The
// timestamp is in milliseconds; one that looks like seconds is scaled, then held to the 5-minute window.
export async function verifyCashfreeSignature(secret, rawBody, timestamp, signature, now = Date.now()) {
  if (!secret || !timestamp || !signature || !/^\d{1,16}$/.test(timestamp)) return false;
  let ts = Number(timestamp);
  if (ts < 1e12) ts *= 1000;
  if (Math.abs(now - ts) > WEBHOOK_TOLERANCE_MS) return false;
  const expected = await hmacBase64(secret, `${timestamp}${rawBody}`);
  return constantTimeEqual(String(signature), expected);
}

// Test helper and documentation in one: what a correctly signed webhook carries.
export async function signCashfreeWebhook(secret, rawBody, timestamp) {
  return hmacBase64(secret, `${timestamp}${rawBody}`);
}

// The method to record on a paid order. UPI is the only one offered; anything else is recorded as what
// it was, so the owner can see it, rather than relabelled.
export function paidMethod(payment) {
  // upi, upi_ppi and upi_credit_card all run over UPI.
  return payment && String(payment.payment_group || "").startsWith("upi") ? "upi" : "cashfree";
}
