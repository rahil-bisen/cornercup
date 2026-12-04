import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { loadSiteConfig } from "../lib/config.js";
import { loadRazorpay } from "../lib/razorpay.js";
import { money } from "../lib/money.js";
import { orderLabel } from "../lib/orderNumber.js";
import { gatewayEnabled, gatewayProvider } from "../lib/payments.js";
import { MotionButton } from "./MotionButton.jsx";
import CashfreePay from "./CashfreePay.jsx";

export const CONFIRM_POLL_MS = 2500;
const CONFIRM_POLLS = 24; // about a minute

// Online money goes through the deployment's gateway only: Cashfree (UPI only), or Razorpay after a
// rollback. No UPI ID is shown to guests, so nothing can be transferred to a handle the café is not
// watching. Paying at the counter stays as the offline option.
export default function PaymentPanel({ order, onUpdated, trackToken }) {
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState("");
  // Set the moment Razorpay hands back a payment id. From then on this card never offers Pay or the
  // counter again: the money has left the guest, and only confirmation is outstanding.
  const [paidId, setPaidId] = useState("");
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState("");

  // While confirming, re-read the order every 2.5 s for about a minute so it flips to Paid on its own.
  // The parent's refresh is a new function each render, so it is read through a ref: the timer must
  // not restart (and its one-minute count reset) every time the order is re-read.
  const onUpdatedRef = useRef(onUpdated);
  onUpdatedRef.current = onUpdated;
  useEffect(() => {
    if (!paidId) return undefined;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      onUpdatedRef.current();
      if (polls >= CONFIRM_POLLS) {
        clearInterval(timer);
        setSlow(true);
      }
    }, CONFIRM_POLL_MS);
    return () => clearInterval(timer);
  }, [paidId]);

  useEffect(() => {
    let alive = true;
    loadSiteConfig()
      .then((value) => {
        if (alive) setConfig(value);
      })
      .catch((err) => {
        if (alive) setError(err.message);
      });
    return () => {
      alive = false;
    };
  }, []);

  // Same rule the checkout uses, so a café is never shown a pay button this deployment cannot honour.
  const gateway = gatewayEnabled(config);
  const provider = gatewayProvider(config);

  const startCheckout = async () => {
    setBusy("checkout");
    setError("");
    try {
      const { payment } = await api(`/api/orders/${order.id}/payment/razorpay`, {
        method: "POST",
        // The order token is the capability; an id alone no longer starts a payment.
        headers: { "x-order-token": trackToken || "" },
        body: JSON.stringify({}),
      });
      const Razorpay = await loadRazorpay();

      const checkout = new Razorpay({
        key: payment.keyId,
        order_id: payment.razorpayOrderId,
        amount: payment.amount,
        currency: payment.currency,
        name: payment.name,
        description: payment.description,
        theme: { color: "#231713" },
        handler: async (response) => {
          setBusy("");
          setError("");
          setPaidId((response && response.razorpay_payment_id) || "pending");
          try {
            const result = await api(`/api/orders/${order.id}/payment/razorpay/verify`, {
              method: "POST",
              body: JSON.stringify({
                razorpay_order_id: response && response.razorpay_order_id,
                razorpay_payment_id: response && response.razorpay_payment_id,
                razorpay_signature: response && response.razorpay_signature,
              }),
            });
            void result; // the order itself is the truth; polling picks up the confirmation
          } catch {
            // The payment left the guest; a webhook or the owner's re-check can still confirm it.
          } finally {
            onUpdated();
          }
        },
        modal: {
          ondismiss: () => setBusy(""),
        },
      });

      checkout.on("payment.failed", (response) => {
        setError((response && response.error && response.error.description) || "That payment didn't go through.");
        setBusy("");
      });

      checkout.open();
    } catch (err) {
      setError(err.message);
      setBusy("");
    }
  };

  const payAtCounter = async () => {
    setBusy("counter");
    setError("");
    try {
      await api(`/api/orders/${order.id}/payment`, {
        method: "POST",
        headers: { "x-order-token": trackToken || "" },
        body: JSON.stringify({ status: "counter" }),
      });
      onUpdated();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  };

  if (!config) {
    return (
      <section className="pay-card">
        <p className="muted small">{error || "Preparing payment…"}</p>
      </section>
    );
  }

  return (
    <section className="pay-card">
      <header className="pay-head">
        {/* "Pay now" reads as an online payment, so a counter-only café gets a neutral heading. */}
        <p className="eyebrow">{gateway ? "Pay now" : "Your bill"}</p>
        <p className="pay-amount">{money(order.totalCents)}</p>
        <p className="muted small">
          {config.cafe.name} · {order.tableLabel}
        </p>
      </header>

      {provider === "cashfree" ? (
        <div className="gateway">
          <CashfreePay order={order} trackToken={trackToken} onUpdated={onUpdated} onCounter={payAtCounter} counterBusy={busy === "counter"} />
        </div>
      ) : gateway ? (
        <div className="gateway">
          {paidId ? (
            <div className="checkout-status" role="status">
              <p>
                <strong>Payment received, confirming…</strong>
              </p>
              <p className="muted small">
                {slow
                  ? "The payment is taking longer than usual. Please don't pay again: show this screen to staff if it doesn't update."
                  : "This updates by itself in a few seconds. Please don't pay again."}
              </p>
            </div>
          ) : (
            <>
              <MotionButton className="btn primary" primary arrow={false} status={busy === "checkout" ? "busy" : "idle"} onClick={startCheckout} disabled={Boolean(busy)}>
                {busy === "checkout" ? "Opening checkout…" : `Pay ${money(order.totalCents)}`}
              </MotionButton>

              <p className="muted small center">
                The order confirms itself once the payment clears.
              </p>

              <button type="button" className="link-btn center-self" onClick={payAtCounter} disabled={Boolean(busy)}>
                {busy === "counter" ? "Saving…" : "I'll pay at the counter instead"}
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="gateway">
          <p className="pay-hint">
            Online payment isn&apos;t switched on for this café yet, so pay at the counter when you leave.
          </p>
          <MotionButton className="btn primary" primary arrow={false} status={busy === "counter" ? "busy" : "idle"} onClick={payAtCounter} disabled={Boolean(busy)}>
            {busy === "counter" ? "Saving…" : "I'll pay at the counter"}
          </MotionButton>
        </div>
      )}

      {error && <p className="alert" role="alert">{error}</p>}

      <p className="muted small center">
        Order <span className="cq-copy">{orderLabel(order)}</span> is already with the kitchen — paying now just settles the bill.
      </p>
    </section>
  );
}
