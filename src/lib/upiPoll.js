// Waiting for a UPI payment: ask the server every 3 s, for at most 3 minutes, whether it has cleared.
// The browser never decides a payment is paid; it only reports what the verify route says.
export const UPI_POLL_MS = 3000;
export const UPI_POLL_LIMIT_MS = 3 * 60 * 1000;
// Back on the order page after an attempt (UPI app, reload, return_url): how long to confirm before
// offering anything else.
export const UPI_CONFIRM_LIMIT_MS = 60 * 1000;
// Right after the guest comes back from the UPI app the answer is usually seconds away: ask every
// second for the first 10 s, then every 3 s.
export const upiFastSchedule = (elapsedMs) => (elapsedMs < 10 * 1000 ? 1000 : UPI_POLL_MS);

// A 10-digit Indian mobile number; +91, 91 or a leading 0 are dropped. The server checks it again.
export function cleanMobile(value) {
  const digits = String(value || "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

// The guest's mobile number, remembered on this device only so later UPI payments skip the step.
// Nothing else about a payment is stored. Storage can be blocked (private mode), so every access is guarded.
export const PHONE_KEY = "cq_phone";

export function readSavedPhone(storage = globalThis.localStorage) {
  try {
    return cleanMobile(storage.getItem(PHONE_KEY));
  } catch {
    return null;
  }
}

export function savePhone(digits, storage = globalThis.localStorage) {
  try {
    storage.setItem(PHONE_KEY, digits);
  } catch {
    // blocked storage: the guest is simply asked again next time
  }
}

// "9876543210" → "+91 98xxxxxx10"
export function maskMobile(digits) {
  return `+91 ${digits.slice(0, 2)}xxxxxx${digits.slice(-2)}`;
}

const FAILED = ["FAILED", "USER_DROPPED", "CANCELLED", "VOID"];

// One verify answer → "paid" | "failed" | "pending". `ignoreId` is an attempt that had already ended
// before this one started, so its failure is not this attempt's.
export function classifyPayment(result, ignoreId = null) {
  if (!result) return "pending";
  if (result.paymentStatus === "confirmed") return "paid";
  // A payment Cashfree took but the server refused (wrong amount): staff have to look at it.
  if (result.reason) return "failed";
  if (FAILED.includes(result.state) && (!result.paymentId || result.paymentId !== ignoreId)) return "failed";
  return "pending";
}

// Calls check() now and then every intervalMs (a number, or a function of the elapsed ms) until it says paid or failed, or limitMs has passed
// ("timeout"). onState gets every outcome. Returns stop(). Timers and clock are injectable for tests.
export function pollPayment({
  check,
  onState,
  ignoreId = null,
  intervalMs = UPI_POLL_MS,
  limitMs = UPI_POLL_LIMIT_MS,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const start = now();
  let timer = null;
  let stopped = false;
  const tick = async () => {
    let result = null;
    try {
      result = await check();
    } catch {
      result = null; // a network blip is not an answer: keep waiting
    }
    if (stopped) return;
    const outcome = classifyPayment(result, ignoreId);
    if (outcome === "pending" && now() - start >= limitMs) {
      stopped = true;
      onState("timeout", result);
      return;
    }
    if (outcome !== "pending") stopped = true;
    onState(outcome, result);
    if (!stopped) timer = setTimer(tick, typeof intervalMs === "function" ? intervalMs(now() - start) : intervalMs);
  };
  tick();
  return () => {
    stopped = true;
    if (timer) clearTimer(timer);
  };
}
