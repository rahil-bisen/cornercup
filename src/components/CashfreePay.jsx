// Paying online with Cashfree, UPI only. The server creates the Cashfree order (restricted to UPI) and
// hands back a payment session; this card asks for the mobile number Cashfree requires, then:
//   desktop: shows Cashfree's UPI QR code right here, to scan with any UPI app;
//   mobile:  opens Cashfree's checkout, which lists the UPI apps on the phone (intent).
// If the QR can't be shown, it falls back to the checkout. Either way it then waits: the verify route
// is asked every 3 s for up to 3 minutes. Only the server ever says "paid".
// A page that opens on an order with a Cashfree attempt already started (back from the UPI app, a
// reload, or Cashfree's return_url) first confirms with the server for up to a minute and shows no
// Pay button meanwhile, so a payment that went through is never offered again.
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { loadCashfree } from "../lib/loadCashfree.js";
import { money } from "../lib/money.js";
import { cleanMobile, maskMobile, pollPayment, readSavedPhone, savePhone, UPI_CONFIRM_LIMIT_MS } from "../lib/upiPoll.js";
import { MotionButton } from "./MotionButton.jsx";

export const UPI_ONLY_NOTE = "Online payments are by UPI only.";

export default function CashfreePay({ order, trackToken, onUpdated, onCounter, counterBusy }) {
  // A valid number saved on this device skips the input; a missing or tampered one asks again.
  const [saved, setSaved] = useState(() => readSavedPhone());
  const [editing, setEditing] = useState(() => !readSavedPhone());
  const [phone, setPhone] = useState("");
  // (confirming →) idle → starting → waiting → paid | failed | timeout
  const [phase, setPhase] = useState(() => (order.paymentMethod === "cashfree" ? "confirming" : "idle"));
  const startingRef = useRef(false);
  const [qr, setQr] = useState(null); // { cashfree, sessionId } while the desktop QR is on screen
  const [error, setError] = useState("");
  const qrId = `cfqr${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const stopRef = useRef(null);
  const baselineRef = useRef(null);
  const onUpdatedRef = useRef(onUpdated);
  onUpdatedRef.current = onUpdated;
  const headers = { "x-order-token": trackToken || "" };

  const verify = () => api(`/api/orders/${order.id}/payment/cashfree/verify`, { method: "POST", headers, body: "{}" });

  const wait = () => {
    if (stopRef.current) stopRef.current();
    setPhase("waiting");
    setError("");
    stopRef.current = pollPayment({
      check: verify,
      ignoreId: baselineRef.current,
      onState: (outcome, result) => {
        if (outcome === "paid") {
          setQr(null);
          setPhase("paid");
          onUpdatedRef.current();
        } else if (outcome === "failed") {
          setQr(null);
          setPhase("failed");
          if (result && result.paymentId) baselineRef.current = result.paymentId;
          setError(
            result && result.reason
              ? "We couldn't confirm this payment. Please don't pay again: show this screen to staff."
              : "That UPI payment didn't go through."
          );
        } else if (outcome === "timeout") {
          setPhase("timeout");
        }
      },
    });
  };

  // An attempt was already started for this order: ask the server (which asks Cashfree) before
  // offering Pay. Nothing is read from the URL. Runs once, on load only; it never opens the checkout.
  useEffect(() => {
    if (phase !== "confirming") return undefined;
    stopRef.current = pollPayment({
      check: verify,
      limitMs: UPI_CONFIRM_LIMIT_MS,
      onState: (outcome, result) => {
        if (outcome === "paid") {
          setPhase("paid");
          onUpdatedRef.current();
        } else if (outcome === "failed") {
          if (result && result.paymentId) baselineRef.current = result.paymentId;
          setPhase("failed");
          setError(
            result && result.reason
              ? "We couldn't confirm this payment. Please don't pay again: show this screen to staff."
              : "That UPI payment didn't go through. You can try again."
          );
        } else if (outcome === "timeout") {
          setPhase("timeout");
        } else if (result && result.state === "NOT_ATTEMPTED") {
          // Checkout was opened but no payment was made: nothing to wait for.
          stopRef.current();
          setPhase("idle");
        }
      },
    });
    return () => stopRef.current && stopRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => stopRef.current && stopRef.current(), []);

  const openCheckout = (cashfree, sessionId) => {
    setQr(null);
    wait();
    // Resolves when the guest closes the checkout or the payment ends; check straight away either way.
    Promise.resolve(cashfree.checkout({ paymentSessionId: sessionId, redirectTarget: "_modal" }))
      .then(() => wait())
      .catch(() => {});
  };

  // The desktop QR, mounted once its box is on screen. Any trouble falls back to the checkout.
  useEffect(() => {
    if (!qr) return undefined;
    const { cashfree, sessionId } = qr;
    let done = false;
    let component;
    const fallback = () => {
      if (done) return;
      done = true;
      openCheckout(cashfree, sessionId);
    };
    try {
      component = cashfree.create("upiQr", { values: { size: "220px" } });
      component.on("loaderror", fallback);
      component.on("ready", () => {
        Promise.resolve(cashfree.pay({ paymentMethod: component, paymentSessionId: sessionId, redirect: "if_required" }))
          .then((result) => {
            if (result && result.error && !done) fallback();
            else wait();
          })
          .catch(fallback);
      });
      component.mount(`#${qrId}`);
    } catch {
      fallback();
    }
    return () => {
      done = true;
      try {
        if (component) component.destroy();
      } catch {
        // already gone
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qr]);

  const start = async () => {
    // One tap, one request: a second tap before React re-renders the disabled button is ignored.
    if (startingRef.current) return;
    const digits = editing ? cleanMobile(phone) : saved;
    if (!digits) {
      setEditing(true);
      setError("Enter a 10-digit mobile number to pay by UPI.");
      return;
    }
    if (stopRef.current) stopRef.current();
    startingRef.current = true;
    setQr(null);
    setPhase("starting");
    setError("");
    try {
      const { payment } = await api(`/api/orders/${order.id}/payment/cashfree`, {
        method: "POST",
        headers,
        body: JSON.stringify({ phone: digits }),
      });
      // The server accepted the number and Cashfree created the order: remember it for next time.
      savePhone(digits);
      setSaved(digits);
      setEditing(false);
      // Where things stand before this attempt: an attempt that already failed is not this one.
      const before = await verify().catch(() => null);
      if (before && before.paymentStatus === "confirmed") {
        setPhase("paid");
        onUpdatedRef.current();
        return;
      }
      baselineRef.current = before && before.paymentId ? before.paymentId : null;
      const cashfree = await loadCashfree(payment.mode);
      const touch = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      if (touch) {
        openCheckout(cashfree, payment.paymentSessionId);
      } else {
        setQr({ cashfree, sessionId: payment.paymentSessionId });
        wait();
      }
    } catch (err) {
      if (err.code === "paid") {
        // Already paid (here, or in another tab): show the order as paid, never a second checkout.
        setPhase("paid");
        onUpdatedRef.current();
        return;
      }
      setPhase("idle");
      setError(err.message);
    } finally {
      startingRef.current = false;
    }
  };

  const busy = phase === "starting";
  const waiting = phase === "waiting" || phase === "timeout";

  return (
    <div className="upi-pay">
      {phase === "confirming" ? (
        <p className="checkout-status" role="status">
          <strong>Confirming your payment…</strong>
          <span className="muted small"> This takes a few seconds. Please don&apos;t pay again.</span>
        </p>
      ) : phase === "paid" ? (
        <p className="checkout-status" role="status">
          <strong>Payment confirmed.</strong>
        </p>
      ) : waiting ? (
        <div className="checkout-status" role="status">
          <p>
            <strong>{phase === "timeout" ? "We haven't seen the payment yet." : "Waiting for your UPI app…"}</strong>
          </p>
          {qr && (
            <>
              <div id={qrId} className="upi-qr" />
              <p className="muted small center">Scan with any UPI app to pay {money(order.totalCents)}.</p>
            </>
          )}
          <p className="muted small">
            {phase === "timeout"
              ? "If money left your account, tap “I've paid, check again”. Please don't pay twice."
              : "Approve the payment in your UPI app. This updates by itself."}
          </p>
          <div className="upi-actions">
            <button type="button" className="btn" onClick={wait}>
              I&apos;ve paid, check again
            </button>
            <button type="button" className="link-btn" onClick={start}>
              Try again
            </button>
          </div>
        </div>
      ) : (
        <>
          {editing ? (
            <label className="field upi-phone">
              <span>Mobile number</span>
              <input
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                maxLength={16}
                placeholder="10-digit mobile"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                disabled={busy}
              />
              <span className="muted small">Cashfree needs it for the UPI payment. It&apos;s saved only on this device for next time.</span>
            </label>
          ) : (
            <p className="muted small upi-paying-as">
              Paying as {maskMobile(saved)} ·{" "}
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setPhone("");
                  setEditing(true);
                }}
                disabled={busy}
              >
                Change
              </button>
            </p>
          )}
          <MotionButton className="btn primary" primary arrow={false} status={busy ? "busy" : "idle"} onClick={start} disabled={busy || counterBusy}>
            {busy ? "Starting UPI payment…" : phase === "failed" ? "Try again" : `Pay ${money(order.totalCents)} by UPI`}
          </MotionButton>
          <p className="muted small center">{UPI_ONLY_NOTE} The order confirms itself once the payment clears.</p>
          <button type="button" className="link-btn center-self" onClick={onCounter} disabled={busy || counterBusy}>
            {counterBusy ? "Saving…" : "I'll pay at the counter instead"}
          </button>
        </>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
