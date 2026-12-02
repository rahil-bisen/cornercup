// Which payment rail a checkout declares.
//
// The server accepts "counter" (pay at the counter) or the deployment's gateway ("cashfree", or
// "razorpay" after a rollback) and refuses anything else. That allowlist is deliberately strict, so the
// browser must send the right one instead of relying on a default: a café with no gateway used to send
// "razorpay" and the guest was then shown a payment panel that could only answer 503.
//
// The decision comes from the café's own configuration (`GET /api/cafes/<slug>/config`):
//
//   payments: { provider: "cashfree" | "razorpay" | "none", gateway: boolean, mode?, keyId, testMode }
//
// Only a café that reports BOTH a known provider and a live gateway gets the online rail. Everything
// else — no config yet, a malformed payload, keys missing on the deployment — fails safe to "counter",
// which never promises a payment the deployment cannot take. Service mode is not consulted: a counter
// café with a live gateway still collects online (pay, then pick up), and that flow must keep working.
export const PAYMENT_COUNTER = "counter";
export const PAYMENT_RAZORPAY = "razorpay";
export const PAYMENT_CASHFREE = "cashfree";

const ALLOWED = [PAYMENT_COUNTER, PAYMENT_RAZORPAY, PAYMENT_CASHFREE];

// True only for the exact shape the server publishes with a live gateway. Anything else is "not
// configured", including a truthy gateway with an unknown provider.
export function gatewayEnabled(config) {
  const payments = config && typeof config === "object" ? config.payments : null;
  if (!payments || typeof payments !== "object") return false;
  return (payments.provider === PAYMENT_RAZORPAY || payments.provider === PAYMENT_CASHFREE) && payments.gateway === true;
}

// The live gateway's name, or null.
export function gatewayProvider(config) {
  return gatewayEnabled(config) ? config.payments.provider : null;
}

// True when the live gateway runs on test keys or Cashfree's sandbox (no real money moves).
export function paymentTestMode(config) {
  return gatewayEnabled(config) && config.payments.testMode === true;
}

// The value the checkout POST must carry. Never returns anything outside the server's allowlist.
export function checkoutPaymentMethod(config) {
  const method = gatewayProvider(config) || PAYMENT_COUNTER;
  return ALLOWED.includes(method) ? method : PAYMENT_COUNTER;
}
