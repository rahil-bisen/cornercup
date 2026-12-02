// Cashfree pieces that need no server: rupee conversion, the UPI-only order body, webhook signatures,
// and the browser's wait for a UPI payment (classification and the 3-minute limit).
import test from "node:test";
import assert from "node:assert/strict";
import {
  cashfreeApi,
  cashfreeOrderBody,
  indianMobile,
  paidMethod,
  rupees,
  signCashfreeWebhook,
  toPaise,
  verifyCashfreeSignature,
} from "../worker/cashfree.js";
import { classifyPayment, cleanMobile, maskMobile, PHONE_KEY, pollPayment, readSavedPhone, savePhone, UPI_CONFIRM_LIMIT_MS, UPI_POLL_LIMIT_MS, UPI_POLL_MS, upiFastSchedule } from "../src/lib/upiPoll.js";

test("rupees: paise to a two-decimal string with integer arithmetic", () => {
  assert.equal(rupees(1999), "19.99");
  assert.equal(rupees(2000), "20.00");
  assert.equal(rupees(5), "0.05");
  assert.equal(rupees(10), "0.10");
  assert.equal(rupees(123456789), "1234567.89");
  // Amounts whose float maths goes wrong (0.29 * 100 = 28.999…) stay exact.
  assert.equal(rupees(29), "0.29");
  assert.equal(rupees(1015), "10.15");
  assert.throws(() => rupees(19.5));
  assert.throws(() => rupees(-1));
});

test("toPaise: Cashfree amounts back to paise, and nothing odd is accepted", () => {
  assert.equal(toPaise(19.99), 1999);
  assert.equal(toPaise("19.99"), 1999);
  assert.equal(toPaise(20), 2000);
  assert.equal(toPaise(19.9), 1990);
  assert.equal(toPaise(10.15), 1015);
  for (const bad of ["-1", "1e3", "19.999", "", null, undefined, "abc"]) assert.equal(toPaise(bad), null, String(bad));
  // Every amount we can issue reads back exactly.
  for (let c = 100; c < 100000; c += 7) assert.equal(toPaise(Number(rupees(c))), c);
});

test("the create-order body restricts payment to UPI, server-side, for the exact amount", () => {
  const body = cashfreeOrderBody({ order: { id: "AB12CD", total_cents: 1999 }, slug: "corner", phone: "9876543210", origin: "https://cornerqr.in" });
  assert.equal(body.order_id, "AB12CD");
  assert.equal(body.order_currency, "INR");
  assert.match(JSON.stringify(body), /"order_amount":19\.99[,}]/);
  assert.equal(body.order_meta.payment_methods, "upi");
  assert.deepEqual(body.order_meta.payment_methods_filters, { methods: { action: "ALLOW", values: ["upi"] } });
  assert.equal(body.order_meta.notify_url, "https://cornerqr.in/api/cafes/corner/cashfree/webhook");
  assert.equal(body.order_meta.return_url, "https://cornerqr.in/c/corner/order/AB12CD");
  assert.equal(body.order_meta.return_url.includes("#"), false, "no tracking token goes to Cashfree");
  const atTable = cashfreeOrderBody({ order: { id: "AB12CD", table_id: 7, total_cents: 1999 }, slug: "corner", phone: "9876543210", origin: "https://cornerqr.in" });
  assert.equal(atTable.order_meta.return_url, "https://cornerqr.in/c/corner/t/7/order/AB12CD", "a table order returns to its table's order page");
  assert.match(body.customer_details.customer_id, /^[A-Za-z0-9]{3,50}$/);
  assert.equal(body.customer_details.customer_phone, "9876543210");
});

test("mobile numbers: 10 Indian digits, on both sides", () => {
  for (const ok of ["9876543210", "+91 98765 43210", "09876543210", "919876543210", "98765-43210"]) {
    assert.equal(indianMobile(ok), "9876543210", ok);
    assert.equal(cleanMobile(ok), "9876543210", ok);
  }
  for (const bad of ["", "12345", "5876543210", "98765432101", "abcdefghij"]) {
    assert.equal(indianMobile(bad), null, bad);
    assert.equal(cleanMobile(bad), null, bad);
  }
});

test("paid method: UPI groups record upi; anything else is recorded as it was", () => {
  assert.equal(paidMethod({ payment_group: "upi" }), "upi");
  assert.equal(paidMethod({ payment_group: "upi_credit_card" }), "upi");
  assert.equal(paidMethod({ payment_group: "credit_card" }), "cashfree");
  assert.equal(paidMethod({}), "cashfree");
});

const SECRET = "test-cashfree-secret";
const RAW = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: "AB12CD" } } });

test("webhook signature: valid", async () => {
  const ts = String(Date.now());
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, ts, await signCashfreeWebhook(SECRET, RAW, ts)), true);
});

test("webhook signature: wrong secret, tampered body, tampered timestamp, missing parts", async () => {
  const ts = String(Date.now());
  const good = await signCashfreeWebhook(SECRET, RAW, ts);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, ts, await signCashfreeWebhook("other-secret", RAW, ts)), false);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW.replace("AB12CD", "ZZ99ZZ"), ts, good), false);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, String(Number(ts) + 1), good), false);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, ts, ""), false);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, "", good), false);
  assert.equal(await verifyCashfreeSignature("", RAW, ts, good), false);
});

test("webhook signature: a stale (or future) timestamp is refused even when correctly signed", async () => {
  const now = Date.now();
  const stale = String(now - 5 * 60 * 1000 - 1);
  const future = String(now + 5 * 60 * 1000 + 1000);
  const edge = String(now - 4 * 60 * 1000);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, stale, await signCashfreeWebhook(SECRET, RAW, stale), now), false);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, future, await signCashfreeWebhook(SECRET, RAW, future), now), false);
  assert.equal(await verifyCashfreeSignature(SECRET, RAW, edge, await signCashfreeWebhook(SECRET, RAW, edge), now), true);
});

test("classifyPayment: only the server's confirmed means paid; an older failure is ignored", () => {
  assert.equal(classifyPayment(null), "pending");
  assert.equal(classifyPayment({ paymentStatus: "unpaid", state: "PENDING" }), "pending");
  assert.equal(classifyPayment({ paymentStatus: "unpaid", state: "SUCCESS" }), "pending", "SUCCESS alone is not paid");
  assert.equal(classifyPayment({ paymentStatus: "confirmed" }), "paid");
  assert.equal(classifyPayment({ paymentStatus: "unpaid", state: "FAILED", paymentId: "2" }), "failed");
  assert.equal(classifyPayment({ paymentStatus: "failed", state: "USER_DROPPED", paymentId: "2" }), "failed");
  assert.equal(classifyPayment({ paymentStatus: "unpaid", state: "FAILED", paymentId: "1" }, "1"), "pending");
  assert.equal(classifyPayment({ paymentStatus: "unpaid", state: "SUCCESS", reason: "amount-mismatch" }), "failed");
});

// A fake clock and timer queue, so the 3-minute wait runs instantly.
function fakeTime() {
  let t = 0;
  const queue = [];
  return {
    now: () => t,
    setTimer: (fn, ms) => {
      const handle = { fn, at: t + ms };
      queue.push(handle);
      return handle;
    },
    clearTimer: (handle) => {
      const i = queue.indexOf(handle);
      if (i >= 0) queue.splice(i, 1);
    },
    async run() {
      for (let guard = 0; guard < 1000; guard += 1) {
        await new Promise((r) => setImmediate(r));
        const next = queue.shift();
        if (!next) return;
        t = next.at;
        next.fn();
      }
    },
  };
}

function watch(answers, extra = {}) {
  const clock = fakeTime();
  const seen = [];
  let calls = 0;
  pollPayment({
    check: async () => answers(calls++),
    onState: (outcome) => seen.push(outcome),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    ...extra,
  });
  return { clock, seen, calls: () => calls };
}

test("pending → success: polls every 3 s and stops once confirmed", async () => {
  const w = watch((n) => (n < 3 ? { paymentStatus: "unpaid", state: "PENDING" } : { paymentStatus: "confirmed" }));
  await w.clock.run();
  assert.deepEqual(w.seen, ["pending", "pending", "pending", "paid"]);
  assert.equal(w.calls(), 4);
  assert.equal(w.clock.now(), 3 * UPI_POLL_MS);
});

test("pending → failed: stops on a failed attempt", async () => {
  const w = watch((n) => (n < 2 ? { paymentStatus: "unpaid", state: "PENDING" } : { paymentStatus: "unpaid", state: "FAILED", paymentId: "9" }));
  await w.clock.run();
  assert.deepEqual(w.seen, ["pending", "pending", "failed"]);
});

test("a network error is not an answer: it keeps waiting", async () => {
  const w = watch((n) => {
    if (n === 0) throw new Error("offline");
    return { paymentStatus: "confirmed" };
  });
  await w.clock.run();
  assert.deepEqual(w.seen, ["pending", "paid"]);
});

test("polling stops at the 3-minute limit", async () => {
  const w = watch(() => ({ paymentStatus: "unpaid", state: "PENDING" }));
  await w.clock.run();
  assert.equal(w.seen.at(-1), "timeout");
  assert.equal(w.seen.filter((s) => s === "timeout").length, 1);
  assert.ok(w.clock.now() >= UPI_POLL_LIMIT_MS && w.clock.now() < UPI_POLL_LIMIT_MS + UPI_POLL_MS);
  assert.equal(w.calls(), UPI_POLL_LIMIT_MS / UPI_POLL_MS + 1, "one check every 3 s, then no more");
});

test("back from the UPI app: every second for 10 s, then every 3 s, up to a minute", async () => {
  const times = [];
  let w;
  w = watch(() => (times.push(w ? w.clock.now() : 0), { paymentStatus: "unpaid", state: "PENDING" }), {
    intervalMs: upiFastSchedule,
    limitMs: UPI_CONFIRM_LIMIT_MS,
  });
  await w.clock.run();
  assert.deepEqual(times.slice(0, 12), [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 13000]);
  assert.equal(w.seen.at(-1), "timeout");
  assert.ok(w.clock.now() >= UPI_CONFIRM_LIMIT_MS && w.clock.now() < UPI_CONFIRM_LIMIT_MS + UPI_POLL_MS);
});

test("stop() ends the wait with no further checks", async () => {
  const clock = fakeTime();
  let calls = 0;
  const stop = pollPayment({ check: async () => (calls++, { state: "PENDING" }), onState: () => {}, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer });
  await new Promise((r) => setImmediate(r));
  stop();
  await clock.run();
  assert.equal(calls, 1);
});

test("saved mobile: remembered once, masked, and a missing, tampered or blocked value asks again", () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  assert.equal(readSavedPhone(storage), null, "first payment asks");
  savePhone("9876543210", storage);
  assert.deepEqual([...store.keys()], [PHONE_KEY], "one key, nothing else stored");
  assert.equal(readSavedPhone(storage), "9876543210", "second payment skips the input");
  assert.equal(maskMobile("9876543210"), "+91 98xxxxxx10");
  for (const bad of ["12345", "5876543210", "<script>", ""]) {
    store.set(PHONE_KEY, bad);
    assert.equal(readSavedPhone(storage), null, bad);
  }
  const blocked = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceeded"); } };
  assert.equal(readSavedPhone(blocked), null);
  assert.doesNotThrow(() => savePhone("9876543210", blocked));
});

test("a Cashfree rejection is logged without the guest's mobile number", async () => {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(JSON.stringify(args));
  try {
    const fetchImpl = async () => new Response(JSON.stringify({ code: "customer_details.customer_phone_invalid", type: "invalid_request_error", message: "customer_phone : 9876543210 is invalid" }), { status: 400 });
    await cashfreeApi({ CASHFREE_ENV: "sandbox", CASHFREE_APP_ID: "id", CASHFREE_SECRET_KEY: "sk" }, "/orders", { method: "POST", body: {}, fetchImpl });
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1);
  assert.equal(logged[0].includes("9876543210"), false);
  assert.equal(logged[0].includes('"sk"'), false, "no secret either");
});
