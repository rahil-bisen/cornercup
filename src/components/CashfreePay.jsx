// Paying online with Cashfree, UPI only. The server creates the Cashfree order (restricted to UPI) and
// hands back a payment session; this card asks for the mobile number Cashfree requires (once per device), then:
//   desktop: shows Cashfree's UPI QR code right here, to scan with any UPI app;
//   Android: opens the phone's UPI app chooser (Cashfree's upiApp intent), with an "Open UPI app"
//            button in case the browser didn't let it open by itself;
//   iPhone:  opens Cashfree's checkout, which lists the UPI apps.
// Anything that can't be shown falls back to the checkout. Either way it then waits: the verify route
// is asked every second for 10 s, then every 3 s, for up to 3 minutes, and at once whenever the guest
// comes back to this tab. Only the server ever says "paid".
// A page that opens on an order with a Cashfree attempt already started (back from the UPI app, a
// reload, or Cashfree's return_url) first confirms with the server for up to a minute and shows no
// Pay button meanwhile, so a payment that went through is never offered again.
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { loadCashfree, prewarmCashfree } from "../lib/loadCashfree.js";
import { money } from "../lib/money.js";
import { cleanMobile, maskMobile, pollPayment, readSavedPhone, savePhone, UPI_CONFIRM_LIMIT_MS, upiFastSchedule } from "../lib/upiPoll.js";
import { MotionButton } from "./MotionButton.jsx";
import { payMark } from "../lib/payTiming.js";

export const UPI_ONLY_NOTE = "Online payments are by UPI only.";

// Chrome opens a UPI app only from a click that still counts as the guest's own (about 5 s after a tap),
// and blocks it silently otherwise. So the app is opened by itself only soon after Pay was tapped, and
// the "Open UPI app" button (a fresh tap) is always on screen as well.
const INTENT_WINDOW_MS = 3000;
const isAndroid = () => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent || "");

export default function CashfreePay({ order, trackToken, onUpdated, onCounter, counterBusy }) {
  // A valid number saved on this device skips the input; a missing or tampered one asks again.
  const [saved, setSaved] = useState(() => readSavedPhone());
  const [editing, setEditing] = useState(() => !readSavedPhone());
  const [phone, setPhone] = useState("");
  // (confirming →) idle → starting → waiting → paid | failed | timeout
  // A Cashfree order the server says was never started goes straight to Pay; anything else confirms first.
  const [phase, setPhase] = useState(() => (order.paymentMethod === "cashfree" && order.paymentStarted !== false ? "confirming" : "idle"));
  const startingRef = useRef(false);
  const [qr, setQr] = useState(null); // { cashfree, sessionId } while the desktop QR is on screen
  const [intent, setIntent] = useState(null); // { cashfree, sessionId, tappedAt } while paying through a UPI app (Android)
  const [appReady, setAppReady] = useState(false);
  const appRef = useRef(null); // { cashfree, sessionId, component } once Cashfree's upiApp component is ready
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const [error, setError] = useState("");
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const qrId = `cfqr${uid}`;
  const intentId = `cfupi${uid}`;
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
      intervalMs: upiFastSchedule,
      onState: (outcome, result) => {
        if (outcome === "paid") {
          payMark("paid");
          setQr(null);
          setIntent(null);
          setPhase("paid");
          onUpdatedRef.current();
        } else if (outcome === "failed") {
          setQr(null);
          setIntent(null);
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
    payMark("return");
    stopRef.current = pollPayment({
      check: verify,
      limitMs: UPI_CONFIRM_LIMIT_MS,
      intervalMs: upiFastSchedule,
      onState: (outcome, result) => {
        if (outcome === "paid") {
          payMark("paid");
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

  // The SDK is usually warm from the menu already; this covers a reopened order page.
  useEffect(() => {
    if (order.paymentStatus !== "confirmed") prewarmCashfree();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back from the UPI app (this tab visible again): ask the server now instead of at the next tick,
  // and poll fast again. The webhook is not waited for.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (phaseRef.current === "waiting" || phaseRef.current === "timeout") {
        payMark("return");
        wait();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openCheckout = (cashfree, sessionId) => {
    setQr(null);
    setIntent(null);
    wait();
    // Resolves when the guest closes the checkout or the payment ends; check straight away either way.
    payMark("open-checkout");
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
        payMark("qr-ready");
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

  // Asks Cashfree to open the UPI app chooser for this session. Called straight from a tap (or within
  // a few seconds of one), since that is the only time Chrome lets it open. Same Cashfree order every
  // time, and Cashfree accepts at most one successful payment on it.
  const openApp = () => {
    const app = appRef.current;
    if (!app) return;
    payMark("open-upi-app");
    Promise.resolve(app.cashfree.pay({ paymentMethod: app.component, paymentSessionId: app.sessionId, redirect: "if_required" }))
      .then((result) => {
        if (appRef.current !== app) return;
        if (result && result.error) openCheckout(app.cashfree, app.sessionId);
        else wait();
      })
      .catch(() => appRef.current === app && openCheckout(app.cashfree, app.sessionId));
  };

  // Android: Cashfree's upiApp component, mounted out of sight. If it can't load here (not supported,
  // or the account lacks UPI intent) the checkout opens instead.
  useEffect(() => {
    setAppReady(false);
    appRef.current = null;
    if (!intent) return undefined;
    const { cashfree, sessionId, tappedAt } = intent;
    let done = false;
    let component;
    const fallback = () => {
      if (done) return;
      done = true;
      appRef.current = null;
      openCheckout(cashfree, sessionId);
    };
    try {
      component = cashfree.create("upiApp", { values: { upiApp: "default", buttonText: "Pay", buttonIcon: false } });
      component.on("loaderror", fallback);
      component.on("ready", () => {
        if (done) return;
        appRef.current = { cashfree, sessionId, component };
        setAppReady(true);
        if (Date.now() - tappedAt < INTENT_WINDOW_MS) openApp();
      });
      component.mount(`#${intentId}`);
    } catch {
      fallback();
    }
    return () => {
      done = true;
      appRef.current = null;
      try {
        if (component) component.destroy();
      } catch {
        // already gone
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  const start = async () => {
    // One tap, one request: a second tap before React re-renders the disabled button is ignored.
    if (startingRef.current) return;
    const digits = editing ? cleanMobile(phone) : saved;
    if (!digits) {
      setEditing(true);
      setError("Enter a 10-digit mobile number to pay by UPI.");
      return;
    }
    payMark("tap");
    const tappedAt = Date.now();
    if (stopRef.current) stopRef.current();
    startingRef.current = true;
    setQr(null);
    setIntent(null);
    setPhase("starting");
    setError("");
    try {
      const { payment } = await api(`/api/orders/${order.id}/payment/cashfree`, {
        method: "POST",
        headers,
        body: JSON.stringify({ phone: digits }),
      });
      payMark("session");
      // The server accepted the number and Cashfree created the order: remember it for next time.
      savePhone(digits);
      setSaved(digits);
      setEditing(false);
      // Where things stand before this attempt: an attempt that already failed is not this one. A
      // Cashfree order created just now has no earlier attempts, so that check is skipped; otherwise it
      // runs alongside the SDK load.
      const [before, cashfree] = await Promise.all([
        payment.fresh ? null : verify().catch(() => null),
        loadCashfree(payment.mode),
      ]);
      payMark("sdk-ready");
      if (before && before.paymentStatus === "confirmed") {
        setPhase("paid");
        onUpdatedRef.current();
        return;
      }
      baselineRef.current = before && before.paymentId ? before.paymentId : null;
      const touch = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      if (touch && isAndroid()) {
        wait();
        setIntent({ cashfree, sessionId: payment.paymentSessionId, tappedAt });
      } else if (touch) {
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
          <strong>Confirming your payment of {money(order.totalCents)}…</strong>
          <span className="muted small"> This takes a few seconds. Please don&apos;t pay again.</span>
        </p>
      ) : phase === "paid" ? (
        <p className="checkout-status" role="status">
          <strong>Paid ✓ - your order is with the kitchen.</strong>
        </p>
      ) : waiting ? (
        <div className="checkout-status" role="status">
          <p>
            <strong>{phase === "timeout" ? "We haven't seen the payment yet." : "Waiting for your UPI app…"}</strong>
          </p>
          {intent && (
            <>
              <div id={intentId} className="sr-only" aria-hidden="true" />
              <MotionButton className="btn primary" primary arrow={false} status={appReady ? "idle" : "busy"} onClick={openApp} disabled={!appReady}>
                {appReady ? `Open UPI app to pay ${money(order.totalCents)}` : "Getting UPI ready…"}
              </MotionButton>
              <button type="button" className="link-btn center-self" onClick={() => openCheckout(intent.cashfree, intent.sessionId)}>
                Pay another way
              </button>
            </>
          )}
          {qr && (
            <>
              <div id={qrId} className="upi-qr" />
              <p className="muted small center">Scan with any UPI app to pay {money(order.totalCents)}.</p>
            </>
          )}
          <p className="muted small">
            {phase === "timeout"
              ? "If money left your account, tap “I've paid, check again”. Please don't pay twice."
              : intent
                ? "Didn't open? Tap “Open UPI app”. Approve the payment there; this page updates by itself."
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
            {busy ? "Opening UPI…" : phase === "failed" ? "Try again" : `Pay ${money(order.totalCents)} with UPI`}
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
