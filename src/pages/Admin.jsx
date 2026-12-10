import { Fragment, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { api, cafePath, cafeSlug } from "../lib/api.js";
import { cafeName, isCafeNotFound, refreshSiteConfig, useSiteConfigState } from "../lib/config.js";
import CafeNotFound from "../components/CafeNotFound.jsx";
import { clockTime, money, timeAgo } from "../lib/money.js";
import { gatewayEnabled, paymentTestMode } from "../lib/payments.js";
import TestModeNotice from "../components/TestModeNotice.jsx";
import { hasDailyNumber, orderLabel, orderMatchesTerm } from "../lib/orderNumber.js";
import DietMark from "../components/DietMark.jsx";
import LineOptions from "../components/LineOptions.jsx";
import { freshLocation } from "../lib/guestLocation.js";
import { placeholderInitial } from "../lib/menuImages.js";
import { useSessionCheck } from "../lib/sessionCheck.js";
import ReconnectNotice from "../components/ReconnectNotice.jsx";
import { MotionButton } from "../components/MotionButton.jsx";
import FlipNumber from "../components/motion/FlipNumber.jsx";
import { LoyaltyTab, WinbackTab } from "./AdminLoyalty.jsx";
import { shiftSalesDate } from "../../worker/sales.js";
import { COMPANY } from "./company.js";
import { shrinkPhoto } from "../lib/shrinkPhoto.js";

const OptionsPanel = lazy(() => import("./AdminOptions.jsx"));

const WARM_MINUTES = 10;
const LATE_MINUTES = 20;

// The board polls for new tickets while someone is looking at it. Ten seconds keeps a fresh order
// visible quickly without turning every idle screen into a request every four seconds; both the
// request budget and the API rate limiter are documented in RATE_LIMIT_CAPACITY_REPORT.md.
const BOARD_POLL_MS = 3 * 1000;

export default function Admin() {
  // The board cannot read its HttpOnly cookie, so the server hands it a CSRF token that proves a
  // sign-out-everywhere request really came from this page and not from another site.
  const [csrfToken, setCsrfToken] = useState("");
  // Bumped after a settings save so the header picks up a renamed café without a page reload.
  const [revision, setRevision] = useState(0);
  const { config, error: configError } = useSiteConfigState(revision);
  // Empty until the config arrives: the header shows a loading bar instead of the generic "Café".
  const cafe = config ? cafeName(config) : "";

  // The session is an HttpOnly cookie, so the page cannot see it — it asks the server on load, then
  // every ten minutes (sliding expiry: the status call renews the session row and reissues this
  // browser's cookie, so a board left open through a long shift keeps working). Only a 401/403 signs
  // the board out; a timeout, a 5xx or a dropped connection shows "Reconnecting…" and retries.
  useEffect(() => {
    localStorage.removeItem("admin_token");
  }, []);
  const { session, setSession, reconnecting } = useSessionCheck("/api/admin/session", (payload) =>
    setCsrfToken(payload && payload.csrfToken ? payload.csrfToken : "")
  );

  // Ordinary sign-out ends this browser only: the server deletes this session's row, so a copied cookie
  // stops working here while every other device keeps its own session. Ending the other devices is a
  // separate, confirmed action.
  const signOut = useCallback(async () => {
    try {
      await api("/api/admin/logout", { method: "POST" });
    } catch {
      /* clearing the screen matters more than the request succeeding */
    }
    setSession("out");
  }, []);

  // Bumps the café's auth version, which kills every session on every device, and the server
  // reissues this browser's cookie in the same response so the board keeps working here.
  const signOutEverywhere = useCallback(async () => {
    const confirmed = window.confirm(
      "Sign out everywhere?\n\nEvery phone, tablet and computer signed into this café's board will be signed out. " +
        "This screen stays signed in."
    );
    if (!confirmed) return;
    try {
      await api("/api/admin/logout-all", { method: "POST", headers: { "x-csrf-token": csrfToken } });
      // The replacement cookie is a different session, so the CSRF token bound to the old one is
      // spent; without this refresh a second sign-out-everywhere would be refused until a reload.
      const payload = await api("/api/admin/session");
      setCsrfToken(payload && payload.csrfToken ? payload.csrfToken : "");
    } catch (err) {
      window.alert(err && err.message ? err.message : "We couldn't sign the other devices out.");
    }
  }, [csrfToken]);

  // A fresh sign-in sets the cookie, but the board still needs the CSRF token that guards
  // "sign out everywhere". This is the same call the mount effect makes, run once after login so the
  // action is not refused until the next reload.
  const startSession = useCallback(async () => {
    try {
      const payload = await api("/api/admin/session");
      setCsrfToken(payload && payload.csrfToken ? payload.csrfToken : "");
    } catch {
      /* the board still opens; a revocation attempt will report its own refusal */
    }
    setSession("in");
  }, []);

  // The board owns the tab title while it is open; the sign-in screens must not inherit the guest
  // menu's title from the page the owner arrived from.
  useEffect(() => {
    if (session === "in") return undefined;
    document.title = cafe ? `Owner sign in · ${cafe}` : "Owner sign in";
  }, [session, cafe]);

  // No café lives at this address, so there is no board to sign in to.
  if (isCafeNotFound(configError)) return <CafeNotFound />;

  if (session === "checking") {
    return (
      <main className="login-wrap">
        <p className="muted small" role="status">
          {reconnecting ? "Can't reach the server right now. Trying again…" : "Checking your session…"}
        </p>
      </main>
    );
  }

  if (session === "out") {
    return <AdminLogin onSignIn={startSession} ownerAuth={config && config.ownerAuth} />;
  }
  return (
    <>
      {reconnecting && <ReconnectNotice />}
      <AdminShell
      onSignOut={signOut}
      onSignOutEverywhere={signOutEverywhere}
      csrfToken={csrfToken}
      cafe={cafe}
      payments={config && config.payments}
      serviceMode={config && config.service ? config.service.mode : null}
      onSettingsSaved={async () => {
        await refreshSiteConfig();
        setRevision((value) => value + 1);
      }}
    />
    </>
  );
}

function AdminLogin({ onSignIn, ownerAuth }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Step two of a two-factor sign-in. A challenge, not the password, is what the code is submitted
  // with, and it is single-use server-side.
  const [challenge, setChallenge] = useState("");
  const [totpCode, setTotpCode] = useState("");
  // A managed café has exactly one way in, so the password form is never rendered for it. The mode is
  // a public label from /api/config; no identity or token reaches this page.
  const managed = ownerAuth === "workos";
  const signedOut = new URLSearchParams(window.location.search).get("signed_out") === "1";
  // An invite arrives in the fragment, which the browser never sends to the server, so a code in a
  // link cannot end up in an access log or a Referer.
  const [claimCode, setClaimCode] = useState(() => {
    const fragment = String(window.location.hash || "").replace(/^#/, "");
    return new URLSearchParams(fragment).get("claim") || "";
  });
  const [claimBusy, setClaimBusy] = useState(false);

  const submitClaim = async (event) => {
    event.preventDefault();
    setClaimBusy(true);
    setError("");
    try {
      const payload = await api(`/api/cafes/${cafeSlug()}/owner/claim/start`, {
        method: "POST",
        body: JSON.stringify({ code: claimCode }),
      });
      // A top-level navigation is the only way to reach the provider: the authorize URL is a page,
      // not an API call the board could follow with fetch.
      window.location.assign(payload.authorizeUrl);
    } catch (err) {
      setError(err.message);
    } finally {
      setClaimBusy(false);
    }
  };

  if (managed) {
    return (
      <main className="login-wrap">
        <div className="login-card">
          <span className="brand-mark" aria-hidden="true">
            ☕
          </span>
          <h1>Owner sign in</h1>
          <p className="muted small">
            This café signs in with a managed identity. You'll be sent to your identity provider and
            brought straight back.
          </p>
          {signedOut && <p className="muted small">You've been signed out.</p>}
          <button
            type="button"
            className="btn primary"
            onClick={() => window.location.assign(`/api/cafes/${cafeSlug()}/owner/start`)}
          >
            Continue to sign in
          </button>
          <form onSubmit={submitClaim}>
            <label className="field">
              <span>First time here? Paste your invite code</span>
              <input
                value={claimCode}
                onChange={(event) => setClaimCode(event.target.value)}
                placeholder="Invite code from your operator"
                autoComplete="one-time-code"
              />
            </label>
            <button type="submit" className="btn" disabled={claimBusy || claimCode.length === 0}>
              {claimBusy ? "Checking…" : "Redeem invite"}
            </button>
          </form>
          {error && <p className="alert" role="alert">{error}</p>}
          <Link className="muted small center" to={cafePath("")}>
            Back to the café site
          </Link>
        </div>
      </main>
    );
  }

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const step = challenge
        ? await api("/api/admin/login/totp", {
            method: "POST",
            body: JSON.stringify({ challenge, code: totpCode }),
          })
        : await api("/api/admin/login", { method: "POST", body: JSON.stringify({ password: pin }) });
      if (step && step.mfaRequired) {
        // The password was right and the account has an authenticator: no session exists yet.
        setChallenge(step.challenge || "");
        setTotpCode("");
        setPin("");
        return;
      }
      onSignIn();
    } catch (err) {
      setError(err.message);
      // A rejected code restarts from the password: the challenge is spent either way on success and
      // the rate limit is the backstop on repeated failures.
      if (challenge) setChallenge("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <span className="brand-mark" aria-hidden="true">
          ☕
        </span>
        <h1>Owner sign in</h1>
        <p className="muted small">
          {challenge
            ? "Enter the 6-digit code from your authenticator app, or one recovery code."
            : "Enter the owner password to open the order board."}
        </p>
        {signedOut && <p className="muted small">You've been signed out.</p>}
        {challenge ? (
          <label className="field">
            <span>Authenticator code</span>
            <input
              className="pin-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(event) => setTotpCode(event.target.value)}
              placeholder="123 456"
              autoFocus
            />
          </label>
        ) : (
          <label className="field">
            <span>Password</span>
            <input
              className="pin-input"
              type="password"
              autoComplete="current-password"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              autoFocus
            />
          </label>
        )}
        {error && <p className="alert" role="alert">{error}</p>}
        <button
          type="submit"
          className="btn primary"
          disabled={busy || (challenge ? totpCode.trim().length < 6 : pin.length === 0)}
        >
          {busy ? "Checking…" : challenge ? "Verify code" : "Open the board"}
        </button>
        <Link className="muted small center" to={cafePath("")}>
          Back to the café site
        </Link>
      </form>
    </main>
  );
}

// Staff need to know whether the gateway is actually live: without keys the rail deliberately falls
// back to counter payments instead of showing a guest a pay button that would fail.
function paymentMode(payments) {
  if (!payments) return "loading…";
  if (!gatewayEnabled({ payments })) return "Guests pay at the counter";
  return payments.provider === "cashfree" ? "UPI payments on (Cashfree)" : "Razorpay checkout on";
}

// A one-off check that browser errors reach Sentry: a signed-in owner opens /c/<slug>/owner?sentry-test=1.
// It throws while rendering, so the app's error boundary reports it and shows its Reload card.
function SentryTest() {
  throw new Error("Sentry test (browser): an owner checked that error reports arrive");
}

function AdminShell({ onSignOut, onSignOutEverywhere, csrfToken, cafe, payments, serviceMode, onSettingsSaved }) {
  // Only this signed-in screen reads it; guests and the sign-in form never do.
  const sentryTest = new URLSearchParams(window.location.search).get("sentry-test") === "1";
  // A pickup café has one code for the whole café instead of one per table.
  const counterService = serviceMode === "counter";
  const [tab, setTab] = useState("orders");
  // A pickup café has no tables, so it has no Tables & QR tab at all; a Counter QR code tab takes its place.
  // The list follows the saved service mode, so a mode change in Café setup updates it without a reload.
  const tabs = [
    ["orders", "Orders"],
    ["today", "Today's menu"],
    ["sales", "Sales"],
    ["loyalty", "Loyalty"],
    ["winback", "Win-back"],
    ["menu", "Menu"],
    counterService ? ["counter-qr", "Counter QR code"] : ["tables", "Tables & QR"],
    ["settings", "Café setup"],
    ["security", "Security"],
  ];
  // If the tab on screen no longer exists (Tables & QR after a switch to counter service, or the reverse),
  // show Orders.
  const activeTab = tabs.some(([key]) => key === tab) ? tab : "orders";

  const call = useCallback(
    async (path, options = {}) => {
      // Every state-changing call carries the CSRF token the session endpoint issued. The server
      // requires it on every owner mutation, so centralising it here is what keeps the board honest.
      const method = String((options && options.method) || "GET").toUpperCase();
      const request =
        method === "GET" || method === "HEAD"
          ? options
          : { ...options, headers: { ...(options.headers || {}), "x-csrf-token": csrfToken } };
      try {
        return await api(path, request);
      } catch (err) {
        // A rejected current password is a 401 too, but the session is fine — signing out here would
        // hide the message and log the owner out for a typo. Only a real session failure signs out.
        if (err.status === 401 && err.code !== "reauth_required") onSignOut();
        throw err;
      }
    },
    [onSignOut, csrfToken]
  );

  return (
    <div className="admin">
      {sentryTest && <SentryTest />}
      <header className="admin-top">
        <div className="admin-brand">
          <span className="brand-mark small" aria-hidden="true">
            ☕
          </span>
          <div>
            {cafe ? (
              <strong>{cafe}</strong>
            ) : (
              // The name is still on its way: a neutral bar instead of the generic "Café" placeholder.
              <strong className="admin-brand-loading" aria-busy="true">
                <span className="skeleton-line" aria-hidden="true" />
                <span className="sr-only">Loading</span>
              </strong>
            )}
            <p className="muted small">Staff screen · {paymentMode(payments)}</p>
          </div>
        </div>
        <div className="admin-top-actions">
          <Link className="btn ghost small-btn" to={cafePath("")}>
            View menu
          </Link>
          <button
            type="button"
            className="btn ghost small-btn"
            onClick={onSignOut}
            title="Signs out this browser only. Other devices stay signed in until their session expires."
          >
            Sign out
          </button>
          <button
            type="button"
            className="btn ghost small-btn"
            onClick={onSignOutEverywhere}
            title="Signs out every device, then keeps this browser signed in."
          >
            Sign out everywhere
          </button>
        </div>
      </header>
      {paymentTestMode({ payments }) && <TestModeNotice />}

      <nav className="admin-tabs" aria-label="Staff sections">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`admin-tab${activeTab === key ? " active" : ""}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* Orders stays mounted behind the other tabs, so its poll, new-order sound and tab title keep going. */}
      <div className="admin-body" hidden={activeTab !== "orders"}>
        <OrdersTab call={call} cafe={cafe} counterOnly={Boolean(payments) && !gatewayEnabled({ payments })} counterService={counterService} />
      </div>
      {activeTab !== "orders" && (
      <div className="admin-body tab-fade" key={activeTab}>
        {activeTab === "today" && <TodayTab call={call} />}
        {activeTab === "sales" && <SalesTab call={call} />}
        {activeTab === "loyalty" && <LoyaltyTab call={call} />}
        {activeTab === "winback" && <WinbackTab call={call} />}
        {activeTab === "menu" && <MenuTab call={call} csrfToken={csrfToken} />}
        {activeTab === "tables" && <TablesTab call={call} />}
        {activeTab === "counter-qr" && <CounterQrCard cafe={cafe} />}
        {activeTab === "settings" && <SettingsTab call={call} onSaved={onSettingsSaved} />}
        {activeTab === "security" && <SecurityTab call={call} onSignOut={onSignOut} />}
      </div>
      )}
    </div>
  );
}

// The café's own CornerQR subscription: a link to the Cashfree payment form, nothing more.
function PlanCard() {
  if (!COMPANY.payLink) return null;
  return (
    <section className="add-form plan-card" aria-labelledby="plan-card-title">
      <div>
        <h2 className="small" id="plan-card-title">Your CornerQR plan</h2>
        <p className="muted small">
          {COMPANY.price} per month after your 14-day free trial. Pay here when your trial ends. Use the phone
          number registered with your café so we can match the payment.
        </p>
      </div>
      <div className="plan-card-actions">
        <a className="btn primary small-btn" href={COMPANY.payLink} target="_blank" rel="noopener noreferrer">
          Pay {COMPANY.price}
        </a>
        <a className="muted small" href={`https://wa.me/${COMPANY.whatsapp}`} target="_blank" rel="noopener noreferrer">
          Questions? WhatsApp us
        </a>
      </div>
    </section>
  );
}

// counterOnly: the café takes no online payment, so every order arrives unpaid and is paid at the counter
// later. Such a board shows and announces every order; the paid-first split only makes sense with a
// gateway, where an unpaid ticket means the guest has not paid yet and the kitchen should wait.
// Paid online, or staff pressed "Payment received" (which stamps paidAt). A guest who only chose to pay
// at the counter still owes the bill.
const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
const isOpen = (order) => ["new", "preparing", "ready"].includes(order.status);
const settled = (order) => order.paymentStatus === "confirmed" || (order.paymentStatus === "counter" && Boolean(order.paidAt));
// Money taken on a ticket, which a cancel has to give back.
const refundCents = (order) => (settled(order) ? order.totalCents : Number(order.paidCents) || 0);
// An action's error stays this long (or until the next action succeeds) before a poll may clear it.
const ACTION_ERROR_MS = 10 * 1000;
// Only an order placed this recently is "new": one that merely came back into the 100 kept is not.
const FRESH_ORDER_MS = 2 * 60 * 1000;
// One AudioContext for the page: browsers limit how many a page may open.
let boardAudio = null;
// What the card shows the moment a payment is tapped, before the server answers.
const paidFields = (paymentStatus) => {
  const paidAt = new Date().toISOString();
  if (paymentStatus === "counter") return { paymentStatus, paymentMethod: "counter", paidAt };
  if (paymentStatus === "confirmed") return { paymentStatus, paidAt };
  return { paymentStatus, paidAt: null };
};

function OrdersTab({ call, cafe, counterOnly = false, counterService = false }) {
  const [orders, setOrders] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [view, setView] = useState("paid");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [arrived, setArrived] = useState([]);
  // Brief animation states: the card fading out of its column, the one that just landed in the next,
  // and the menu item just marked out of stock (its tags show a tick for a moment).
  const [leaving, setLeaving] = useState("");
  const [moved, setMoved] = useState("");
  const [justOut, setJustOut] = useState(null);
  // On unless the owner switched it off: a new order the kitchen doesn't hear is a guest left waiting.
  const [sound, setSound] = useState(() => localStorage.getItem("board_sound") !== "off");
  // True when the browser is holding audio until someone touches the page (autoplay rules). The board
  // then asks for one tap instead of failing silently.
  const [soundBlocked, setSoundBlocked] = useState(false);
  const seen = useRef(null);
  const soundRef = useRef(sound);
  // The latest load answers for the board; a poll waits for the one still running. `pending` holds
  // orders with a PATCH in flight, whose rows a poll leaves as the board shows them.
  const loadSeq = useRef(0);
  const loading = useRef(false);
  const pending = useRef(new Set());
  const errorAt = useRef(0);
  const [undoOut, setUndoOut] = useState(null);

  soundRef.current = sound;
  const counterOnlyRef = useRef(counterOnly);
  counterOnlyRef.current = counterOnly;

  // The board's one AudioContext, created on demand. Browsers start it "suspended" until the page has
  // been touched; that state is what the "Tap to enable sound" prompt reports.
  const audioContext = useCallback(() => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    // A closed context can never play again, so only then is a new one made.
    if (!boardAudio || boardAudio.state === "closed") boardAudio = new AudioCtx();
    return boardAudio;
  }, []);

  // Two rising notes, built on the fly so the board ships no audio file. If the browser is still
  // holding audio, the board says so (the visual alert lands either way).
  const beep = useCallback(() => {
    if (!soundRef.current) return;
    try {
      const ctx = audioContext();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        setSoundBlocked(true);
        return;
      }
      const note = (start, frequency) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.5);
      };
      note(ctx.currentTime, 880);
      note(ctx.currentTime + 0.18, 1180);
    } catch {
      /* no sound, no problem */
    }
  }, [audioContext]);

  // With sound on, find out straight away whether the browser will let it play, rather than at the
  // first order. Any tap anywhere on the page unlocks it; the banner's button is the obvious one.
  const unlockSound = useCallback(async () => {
    const ctx = audioContext();
    if (!ctx) return false;
    try {
      if (ctx.state === "suspended") await ctx.resume();
    } catch {
      /* still blocked */
    }
    const unlocked = ctx.state !== "suspended";
    setSoundBlocked(!unlocked);
    return unlocked;
  }, [audioContext]);

  useEffect(() => {
    if (!sound) {
      setSoundBlocked(false);
      return undefined;
    }
    let ctx = null;
    try {
      ctx = audioContext();
    } catch {
      ctx = null;
    }
    if (!ctx) return undefined;
    setSoundBlocked(ctx.state === "suspended");
    const onFirstTouch = () => {
      unlockSound();
    };
    window.addEventListener("pointerdown", onFirstTouch, { once: true });
    window.addEventListener("keydown", onFirstTouch, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onFirstTouch);
      window.removeEventListener("keydown", onFirstTouch);
    };
  }, [sound, audioContext, unlockSound]);

  const showError = useCallback((message) => {
    errorAt.current = Date.now();
    setError(message);
  }, []);
  const clearError = useCallback(() => {
    errorAt.current = 0;
    setError("");
  }, []);

  // `keepError` after a failed action, so its message stays on screen; a poll clears only its own
  // errors, or an action's once ACTION_ERROR_MS has passed.
  const load = useCallback(async ({ keepError = false, poll = false } = {}) => {
    if (poll && loading.current) return;
    const mine = ++loadSeq.current;
    loading.current = true;
    const actionErrorShowing = () => Date.now() - errorAt.current < ACTION_ERROR_MS;
    try {
      const payload = await call("/api/admin/orders");
      if (mine !== loadSeq.current) return;
      const next = payload.orders || [];
      setOrders((prev) =>
        pending.current.size && prev
          ? next.map((order) => (pending.current.has(order.id) ? prev.find((p) => p.id === order.id) || order : order))
          : next
      );
      setStats(payload.statistics || null);
      if (!keepError && !actionErrorShowing()) setError("");

      // Anything that became a paid ticket since the previous poll is worth a nod — staff are not
      // staring at this screen, they are making coffee.
      // seen: order id → whether it was already paid at the previous check. A ticket is worth a nod
      // when it first appears ready to make, or when an online payment for it lands later (the guest
      // usually opens checkout after the order is already on the board).
      if (seen.current) {
        const fresh = next.filter((order) => {
          if (!seen.current.has(order.id)) {
            if (Date.now() - new Date(order.createdAt).getTime() > FRESH_ORDER_MS) return false;
            return counterOnlyRef.current || settled(order) || order.paymentMethod === "counter";
          }
          return !seen.current.get(order.id) && order.paymentStatus === "confirmed";
        });
        if (fresh.length) {
          // Added to any still highlighted; the same list back keeps the 30 s clear timer running.
          setArrived((prev) => {
            const merged = [...new Set([...prev, ...fresh.map((order) => order.id)])];
            return merged.length === prev.length ? prev : merged;
          });
          beep();
        }
      }
      seen.current = new Map(next.map((order) => [order.id, settled(order)]));
    } catch (err) {
      if (mine === loadSeq.current && !actionErrorShowing()) setError(err.message);
    } finally {
      if (mine === loadSeq.current) loading.current = false;
    }
  }, [call, beep]);

  // The board keeps checking for orders while it is hidden (a background tab, a tablet whose screen
  // went dark): that is exactly when the new-order sound and the "(3) Orders" tab title matter. Browsers
  // may slow a hidden tab's timer, so coming back to the screen also refreshes at once.
  useEffect(() => {
    load();
    const timer = setInterval(() => load({ poll: true }), BOARD_POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") load({ poll: true });
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

  useEffect(() => {
    if (!moved && justOut == null) return undefined;
    const timer = setTimeout(() => {
      setMoved("");
      setJustOut(null);
    }, 1500);
    return () => clearTimeout(timer);
  }, [moved, justOut]);

  useEffect(() => {
    if (!arrived.length) return;
    const timer = setTimeout(() => setArrived([]), 30000);
    return () => clearTimeout(timer);
  }, [arrived]);

  useEffect(() => {
    if (!undoOut) return undefined;
    const timer = setTimeout(() => setUndoOut(null), 10000);
    return () => clearTimeout(timer);
  }, [undoOut]);

  // The title counts what this view shows; the Unpaid tab carries its own count of open, unpaid tickets.
  const inView = (order) => counterOnly || (view === "paid" ? settled(order) : !settled(order));
  const openNow = (orders || []).filter((order) => isOpen(order) && inView(order)).length;
  const waitingUnpaid = (orders || []).filter((order) => isOpen(order) && !settled(order)).length;

  // The tab title is the only part of this screen visible when the phone is in a pocket.
  useEffect(() => {
    // Until the café's name is known the title leaves it out rather than showing a placeholder.
    const suffix = cafe ? ` · ${cafe}` : "";
    document.title = openNow ? `(${openNow}) Orders${suffix}` : `Staff${suffix}`;
    return () => {
      document.title = cafe || "Staff";
    };
  }, [openNow, cafe]);

  const toggleSound = async () => {
    const next = !sound;
    setSound(next);
    soundRef.current = next;
    localStorage.setItem("board_sound", next ? "on" : "off");
    if (!next) return;
    // The toggle is itself a tap, so this is the moment the browser allows audio to start.
    if (await unlockSound()) beep();
  };

  const enableBlockedSound = async () => {
    if (await unlockSound()) beep();
  };

  // The status the board is showing goes with the change, so the server refuses it (409) if another
  // staff member moved the ticket first. Either way the board reloads to show the order as it is now.
  // The card fades out (180ms) while the request is already on its way, then shows in its new column
  // without waiting for the reply; a refusal reloads the board as it really is.
  // `paymentStatus` rides along for "Paid & handed over": one request, so the move and the payment land together.
  const setStatus = async (id, status, paymentStatus) => {
    setBusy(id);
    setLeaving(id);
    pending.current.add(id);
    const shown = (orders || []).find((order) => order.id === id);
    const request = call(`/api/admin/orders/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status, ...(shown ? { expectedStatus: shown.status } : {}), ...(paymentStatus ? { paymentStatus } : {}) }),
    });
    request.catch(() => {}); // handled below; a refusal during the fade is not an unhandled rejection
    await new Promise((resolve) => setTimeout(resolve, reducedMotion() ? 0 : 180));
    const paid = paymentStatus ? paidFields(paymentStatus) : {};
    setOrders((list) => list.map((order) => (order.id === id ? { ...order, status, ...paid } : order)));
    setLeaving("");
    setMoved(id);
    try {
      await request;
      clearError();
    } catch (err) {
      showError(err.message);
    }
    pending.current.delete(id);
    setBusy("");
    await load({ keepError: true });
  };

  // "Paneer just ran out": the same switch as Today's menu, off until the café's midnight, from the
  // ticket the owner is already reading. The reload shows the tag and any unpaid order to call about.
  const markOutOfStock = async (item) => {
    if (!window.confirm(`Mark ${item.name} out of stock for everyone until midnight?`)) return;
    const menuItemId = item.menuItemId;
    setJustOut(menuItemId);
    setOrders((list) =>
      list.map((order) => ({
        ...order,
        items: order.items.map((line) => (line.menuItemId === menuItemId ? { ...line, outOfStock: true } : line)),
      }))
    );
    try {
      await call(`/api/admin/menu/${menuItemId}`, { method: "PATCH", body: JSON.stringify({ available: false, today: true }) });
      clearError();
      setUndoOut(item);
    } catch (err) {
      showError(`${item.name} wasn't marked out of stock: ${err.message}`);
    }
    await load({ keepError: true });
  };

  const undoOutOfStock = async () => {
    const item = undoOut;
    setUndoOut(null);
    try {
      await call(`/api/admin/menu/${item.menuItemId}`, { method: "PATCH", body: JSON.stringify({ available: true }) });
      clearError();
    } catch (err) {
      showError(`${item.name} is still out of stock: ${err.message}`);
    }
    await load({ keepError: true });
  };

  // The card shows the payment at once; the reload afterwards shows what the server kept (a refusal,
  // such as "already paid online", puts it back).
  const setPayment = async (id, paymentStatus) => {
    pending.current.add(id);
    setOrders((list) => list.map((order) => (order.id === id ? { ...order, ...paidFields(paymentStatus) } : order)));
    try {
      await call(`/api/admin/orders/${id}`, { method: "PATCH", body: JSON.stringify({ paymentStatus }) });
      clearError();
    } catch (err) {
      showError(err.message);
    }
    pending.current.delete(id);
    await load({ keepError: true });
  };

  // Asks the gateway whether this ticket's payment went through; marks it paid only if the gateway says so.
  const recheckPayment = async (id) => {
    setBusy(id);
    try {
      const result = await call(`/api/admin/orders/${id}/recheck`, { method: "POST", body: "{}" });
      if (result && result.paymentStatus !== "confirmed") {
        const states = result.states && result.states.length ? result.states.join(", ") : "no payment yet";
        showError(`The payment gateway hasn't confirmed a payment for this order (${states}).`);
      } else {
        clearError();
      }
    } catch (err) {
      showError(err.message);
    }
    try {
      await load({ keepError: true });
    } finally {
      setBusy("");
    }
  };

  const cancelOrder = async (order) => {
    const refund = refundCents(order);
    const message =
      `Cancel order ${orderLabel(order)}? The guest will see it was cancelled by the café.` +
      (refund ? ` This order is already paid, so you'll need to refund ${money(refund)}.` : "");
    if (!window.confirm(message)) return;
    await setStatus(order.id, "cancelled");
  };

  const columns = [
    { key: "new", title: "New", action: "Preparing", next: "preparing" },
    { key: "preparing", title: "Preparing", action: "Ready", next: "ready" },
    { key: "ready", title: "Ready", action: "Served", next: "served" },
  ];

  const matches = (order) => {
    const term = query.trim().toLowerCase();
    if (!term) return true;
    return (
      orderMatchesTerm(order, term) ||
      String(order.tableLabel || "").toLowerCase().includes(term) ||
      (order.items || []).some((item) => String(item.name).toLowerCase().includes(term))
    );
  };

  if (!orders) {
    return <p className="muted">Loading the board…</p>;
  }

  // This is the owner's money screen: paid orders first, everything unsettled behind the second tab.
  const byPayment = counterOnly
    ? orders
    : view === "paid"
      ? orders.filter(settled)
      : orders.filter((order) => !settled(order));
  const visible = byPayment.filter(matches);
  const open = visible.filter((order) => columns.some((column) => column.key === order.status));
  // Served but not paid ("pay when you leave") stays in sight until the money is taken.
  const owing = visible.filter((order) => order.status === "served" && !settled(order));
  const done = visible.filter((order) => (order.status === "served" && settled(order)) || order.status === "cancelled");

  const ageOf = (order) => Math.max(0, Math.round((Date.now() - new Date(order.createdAt).getTime()) / 60000));
  const ageTone = (order, minutes) => {
    if (order.status === "served" || order.status === "cancelled") return "";
    if (minutes >= LATE_MINUTES) return " late";
    if (minutes >= WARM_MINUTES) return " warm";
    return "";
  };

  return (
    <section>
      <div className="board-head-row">
        <h1>{counterOnly ? "Orders" : view === "paid" ? "Paid orders" : "Unpaid / failed"}</h1>
        {arrived.length > 0 && (
          <button type="button" className="new-pill" onClick={() => setArrived([])}>
            {arrived.length} new {arrived.length === 1 ? "order" : "orders"} · tap to clear
          </button>
        )}
        <p className="muted small">Live · refreshes every {BOARD_POLL_MS / 1000}s · {open.length} open</p>
      </div>

      {stats && (
        <div className="stat-strip">
          <div className="stat">
            <span>Collected today</span>
            <strong>{money(stats.collectedCents)}</strong>
            <em>
              {stats.settledOrders} paid {stats.settledOrders === 1 ? "order" : "orders"}
            </em>
          </div>
          <div className="stat">
            <span>Online</span>
            <strong>{money(stats.onlineCents)}</strong>
            <em>UPI</em>
          </div>
          <div className="stat">
            <span>At the counter</span>
            <strong>{money(stats.counterCents)}</strong>
            <em>marked by staff</em>
          </div>
          <div className={`stat${stats.pendingCents ? " warn" : ""}`}>
            <span>Unpaid today</span>
            <strong>{money(stats.pendingCents)}</strong>
            <em>
              {stats.unpaidOrders} {stats.unpaidOrders === 1 ? "order" : "orders"} unpaid
            </em>
          </div>
          <div className="stat">
            <span>Average bill</span>
            <strong>{money(stats.averageCents)}</strong>
            <em>
              {stats.orders} {stats.orders === 1 ? "order" : "orders"} today
            </em>
          </div>
        </div>
      )}

      <div className="board-tools">
        <input
          className="board-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search order number, table or item"
          aria-label="Search orders"
        />
        <button
          type="button"
          className={`sound-btn${sound ? " on" : ""}`}
          onClick={toggleSound}
          aria-pressed={sound}
        >
          {sound ? "🔔 Sound on" : "🔕 Sound off"}
        </button>
      </div>

      {sound && soundBlocked && (
        <div className="sound-blocked" role="status">
          <span>🔇 Your browser is holding the new-order sound until you tap the screen.</span>
          <button type="button" className="btn primary small-btn" onClick={enableBlockedSound}>
            Tap to enable sound
          </button>
        </div>
      )}

      {!counterOnly && (
      <div className="owner-tabs" role="tablist" aria-label="Filter orders by payment">
        <button
          type="button"
          role="tab"
          aria-selected={view === "paid"}
          className={view === "paid" ? "active" : ""}
          onClick={() => setView("paid")}
        >
          Paid
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "unpaid"}
          className={view === "unpaid" ? "active" : ""}
          onClick={() => setView("unpaid")}
        >
          Unpaid / failed
          {waitingUnpaid > 0 && (
            <span className="count" aria-label={`${waitingUnpaid} waiting`}>
              {waitingUnpaid}
            </span>
          )}
        </button>
      </div>
      )}

      {error && <p className="alert" role="alert">{error}</p>}
      {undoOut && (
        <p className="undo-notice" role="status">
          {undoOut.name} is out of stock until midnight.{" "}
          <button type="button" className="link-btn" onClick={undoOutOfStock}>
            Undo
          </button>
        </p>
      )}

      <div className="board tab-fade" key={view}>
        {columns.map((column) => {
          const items = open.filter((order) => order.status === column.key);
          return (
            <div key={column.key} className={`board-col ${column.key}`}>
              <header>
                <h2>{column.title}</h2>
                <span className="count">{items.length}</span>
              </header>
              {items.length === 0 && (
                <p className="empty muted small">{query ? "Nothing matches that search." : "Nothing here yet."}</p>
              )}
              {items.map((order) => {
                const minutes = ageOf(order);
                // A counter café hands over and takes the money in one tap; dine-in keeps "Served".
                const payAndHand = counterService && column.key === "ready" && !settled(order) && order.paymentStatus !== "submitted";
                return (
                  <article
                    key={order.id}
                    className={`order-card${arrived.includes(order.id) ? " is-new" : ""}${leaving === order.id ? " is-leaving" : ""}${moved === order.id ? " is-moved" : ""}`}
                  >
                    <div className="order-card-head">
                      <div>
                        {/* The daily number is what the guest shows or hears; the table (or "Counter")
                            says where it goes. Old orders without a number keep their code. */}
                        <p className="order-table">
                          {hasDailyNumber(order) ? (
                            <>
                              Order{" "}
                              <FlipNumber value={orderLabel(order)} whole flipKey={order.id} off={!arrived.includes(order.id)} />
                            </>
                          ) : (
                            order.tableLabel
                          )}
                          {order.loyaltyReward && (
                            <span className="loyalty-tag" title="This order uses a loyalty reward">
                              Loyalty reward
                            </span>
                          )}
                          {order.autoAdvanced && (
                            <span className="auto-tag" title="Moved automatically when the online payment arrived">
                              Auto
                            </span>
                          )}
                          {(order.locationVerdict === "outside" || order.locationVerdict === "denied") && (
                            <span
                              className="location-tag"
                              title={
                                order.locationVerdict === "outside"
                                  ? `The guest's phone was about ${order.locationDistanceM ?? "?"} m from the café`
                                  : "The guest didn't share their location"
                              }
                            >
                              ⚠ Location not verified
                            </span>
                          )}
                          {order.itemsAdded && (
                            <span className="added-items-tag" title="The guest added items to this order">
                              + Added items
                            </span>
                          )}
                        </p>
                        <p className="order-id">{hasDailyNumber(order) ? order.tableLabel : `#${order.id}`}</p>
                        {isOpen(order) && !settled(order) && order.items.some((item) => item.outOfStock) && (
                          <p className="stock-warning" role="note">
                            ⚠ Has an item that's out of stock. Call the guest before they pay.
                          </p>
                        )}
                        {(order.paymentTxn || order.paymentRef) && (
                          <p className="order-id">{order.paymentTxn || order.paymentRef}</p>
                        )}
                      </div>
                      <div className="order-time">
                        <span className={`order-meta${ageTone(order, minutes)}`}>{timeAgo(order.createdAt)}</span>
                        {settled(order) && order.paidAt && (
                          <span className="order-id">paid {clockTime(order.paidAt)}</span>
                        )}
                      </div>
                    </div>
                    <ul className="order-items cq-copy">
                      {order.items.map((item, index) => (
                        <Fragment key={`${order.id}-${index}`}>
                          {/* Items the guest added later sit under their own heading, once per round. */}
                          {item.round > 0 && (index === 0 || order.items[index - 1].round !== item.round) && (
                            <li className="order-items-added">Added</li>
                          )}
                          <li className={item.outOfStock ? "is-out" : undefined}>
                            <span className="qty">{item.qty}×</span>
                            <span>
                              {item.name}
                              <LineOptions options={item.options} ticket />
                              {item.note && <span className="order-item-note">“{item.note}”</span>}
                            </span>
                            {item.outOfStock ? (
                              <span className={`stock-tag${justOut === item.menuItemId ? " just" : ""}`}>
                                {justOut === item.menuItemId ? "✓ " : ""}Out of stock
                              </span>
                            ) : (
                              isOpen(order) &&
                              item.menuItemId != null && (
                                <button
                                  type="button"
                                  className="stock-btn"
                                  onClick={() => markOutOfStock(item)}
                                  aria-label={`Mark ${item.name} out of stock for today`}
                                >
                                  Out of stock
                                </button>
                              )
                            )}
                          </li>
                        </Fragment>
                      ))}
                    </ul>
                    {order.paidCents > 0 && !settled(order) && order.status !== "cancelled" && (
                      <p className="order-id">
                        Paid {money(order.paidCents)} earlier · {money(order.totalCents - order.paidCents)} due for the added items
                      </p>
                    )}
                    {order.note && <p className="order-note cq-copy">“{order.note}”</p>}
                    <div className="order-pay">
                      <PaymentChip order={order} />
                      {order.paymentStatus === "submitted" && (
                        <button
                          type="button"
                          className="btn ghost small-btn"
                          disabled={busy === order.id}
                          onClick={() => setPayment(order.id, "confirmed")}
                        >
                          Confirm payment
                        </button>
                      )}
                      {paymentProcessing(order) && (
                        <button
                          type="button"
                          className="btn ghost small-btn"
                          disabled={busy === order.id}
                          onClick={() => recheckPayment(order.id)}
                        >
                          Re-check payment
                        </button>
                      )}
                      {!settled(order) && order.paymentStatus !== "submitted" && (
                        <button
                          type="button"
                          className="btn ghost small-btn"
                          disabled={busy === order.id}
                          onClick={() => setPayment(order.id, "counter")}
                        >
                          Payment received
                        </button>
                      )}
                    </div>
                    <div className="order-actions">
                      <button
                        type="button"
                        className="btn primary small-btn"
                        disabled={busy === order.id}
                        onClick={() => (payAndHand ? setStatus(order.id, "served", "counter") : setStatus(order.id, column.next))}
                      >
                        {payAndHand ? `Paid ${money(order.totalCents - (order.paidCents || 0))} & handed over` : column.action}
                      </button>
                      <button
                        type="button"
                        className="btn ghost small-btn danger"
                        disabled={busy === order.id}
                        onClick={() => cancelOrder(order)}
                      >
                        Cancel
                      </button>
                      <span className="order-total">{money(order.totalCents)}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          );
        })}
      </div>

      {owing.length > 0 && (
        <ul className="done-list owing-list" aria-label="Served, still owes">
          {owing.map((order) => (
            <li key={order.id}>
              <span className="done-table">{hasDailyNumber(order) ? orderLabel(order) : order.tableLabel}</span>
              <span className="muted small">
                {hasDailyNumber(order) ? `${order.tableLabel} · ` : ""}Served · still owes {money(order.totalCents - (order.paidCents || 0))}
              </span>
              <button type="button" className="btn primary small-btn" onClick={() => setPayment(order.id, "counter")}>
                Payment received
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="done-block">
        <button type="button" className="link-btn" onClick={() => setShowDone((value) => !value)}>
          {showDone ? "Hide" : "Show"} completed ({done.length})
        </button>
        {showDone && (
          <ul className="done-list">
            {done.map((order) => (
              <li key={order.id} className={order.status}>
                <span className="done-table">
                  {hasDailyNumber(order) ? orderLabel(order) : order.tableLabel}
                </span>
                <span className="muted small">
                  {hasDailyNumber(order) ? order.tableLabel : `#${order.id}`} · {order.items.reduce((sum, item) => sum + item.qty, 0)} items ·{" "}
                  {money(order.totalCents)}
                </span>
                <span className={`badge ${order.status}`}>{order.status}</span>
                {order.status === "cancelled" && refundCents(order) > 0 && (
                  <span className="refund-tag">Refund {money(refundCents(order))}</span>
                )}
              </li>
            ))}
            {done.length === 0 && <li className="muted small">Nothing completed yet.</li>}
          </ul>
        )}
      </div>
    </section>
  );
}

// The guest started an online payment for this ticket (it has a gateway order) and it isn't confirmed
// yet: money may already have left them, so it reads "processing", not "unpaid", and can be re-checked.
const paymentProcessing = (order) =>
  (order.paymentMethod === "razorpay" || order.paymentMethod === "cashfree") &&
  Boolean(order.paymentRef) &&
  order.paymentStatus === "unpaid";

// How a paid online ticket was paid, for its chip.
const PAID_WITH = { upi: "Paid · UPI", razorpay: "Paid · Razorpay", cashfree: "Paid online" };

function PaymentChip({ order }) {
  const labels = {
    unpaid: ["Unpaid", "unpaid"],
    submitted: ["Awaiting confirmation", "pending"],
    confirmed: [PAID_WITH[order.paymentMethod] || "Paid online", "paid"],
    counter: ["Paid at counter", "counter"],
    failed: ["Payment failed", "unpaid"],
  };
  const owedAtCounter = !settled(order) && order.paymentMethod === "counter" && order.paymentStatus !== "failed";
  const [label, tone] = paymentProcessing(order)
    ? ["Payment processing", "pending"]
    : owedAtCounter
      ? ["Pay at counter", "unpaid"]
      : labels[order.paymentStatus] || labels.unpaid;

  return (
    <span className={`pay-chip ${tone}`}>
      {label} · {money(order.totalCents)}
    </span>
  );
}

// A new outlet is configured here instead of by editing Worker variables and redeploying: the name,
// whether the café has tables, its clock, and the contact details the policy pages quote.
const BASE_OFFSETS = [
  { value: 330, label: "India — IST (UTC+5:30)" },
  { value: 0, label: "UTC" },
  { value: 60, label: "Central Europe (UTC+1)" },
  { value: 240, label: "Gulf (UTC+4)" },
  { value: 480, label: "Singapore (UTC+8)" },
  { value: -300, label: "US Eastern (UTC−5)" },
  { value: -480, label: "US Pacific (UTC−8)" },
];

function offsetLabel(minutes) {
  const value = Number(minutes);
  const sign = value < 0 ? "−" : "+";
  const abs = Math.abs(value);
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  return `Current (UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, "0")}` : ""})`;
}

// Which contact details the guest pages (About, Contact and the policies) are missing, by the saved
// settings. Those pages leave a missing detail out rather than show a placeholder, so the owner is told
// here instead.
export function missingContactDetails(settings) {
  if (!settings) return [];
  return [
    ["address", settings.contactAddress],
    ["phone number", settings.contactPhone],
    ["email address", settings.contactEmail],
  ]
    .filter(([, value]) => !String(value || "").trim())
    .map(([label]) => label);
}

const LOCATION_FAIL = "Couldn't get a location. Allow location for this site and try again, ideally near a window.";

// The café's point and how strict the "are you here?" check is. Saved with the rest of the form; the
// test uses the saved point, exactly as a guest's order would.
function LocationSettings({ form, update, saved, call }) {
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const hasPoint = form.locationLat != null && form.locationLng != null;
  const savedPoint = saved && saved.locationLat != null;

  const useHere = async () => {
    setBusy("here");
    setNote("");
    const fields = await freshLocation();
    setBusy("");
    if (!fields.location) return setNote(LOCATION_FAIL);
    update("locationLat", fields.location.lat);
    update("locationLng", fields.location.lng);
    setNote(`Got it (accurate to about ${Math.round(fields.location.accuracy)} m). Save to start using it.`);
  };

  const test = async () => {
    setBusy("test");
    setNote("");
    try {
      const fields = await freshLocation();
      if (!fields.location) return setNote(LOCATION_FAIL);
      const result = await call("/api/admin/location-test", { method: "POST", body: JSON.stringify(fields) });
      setNote(
        result.verdict === "inside"
          ? `Inside ✓ about ${result.distanceM} m from the café's point (radius ${result.radiusM} m, your accuracy ${result.accuracyM} m).`
          : `Outside: about ${result.distanceM} m away (radius ${result.radiusM} m, your accuracy ${result.accuracyM} m). Pay-at-counter orders from here would be refused.`
      );
    } catch (err) {
      setNote(err.message);
    } finally {
      setBusy("");
    }
  };

  return (
    <fieldset className="location-settings">
      <legend>Location check</legend>
      <p className="muted small">
        Stops prank and from-home orders by checking the guest&rsquo;s phone is at the café. Phone location can be off
        indoors, so it never works alone: online UPI orders always go through, and only pay-at-counter orders can be
        refused. Guests&rsquo; coordinates are never saved, only &ldquo;inside&rdquo; or &ldquo;outside&rdquo; and a rough distance.
      </p>
      <label className="field">
        <span>Check</span>
        <select value={form.locationCheck} onChange={(event) => update("locationCheck", event.target.value)}>
          <option value="off">Off: no location check</option>
          <option value="pay_at_counter_only">Pay-at-counter orders only (recommended): guests away from the café pay online by UPI</option>
          <option value="all_orders">All orders: also check UPI orders, and flag them on the board (never refused)</option>
        </select>
      </label>
      <div className="add-grid">
        <label className="field">
          <span>Radius (metres)</span>
          <input
            type="number"
            inputMode="numeric"
            min="25"
            max="2000"
            step="5"
            value={form.locationRadiusM ?? 150}
            onChange={(event) => update("locationRadiusM", event.target.value)}
          />
        </label>
        <div className="field">
          <span>Café&rsquo;s point</span>
          <p className="small">
            {hasPoint ? `${Number(form.locationLat).toFixed(5)}, ${Number(form.locationLng).toFixed(5)}` : "Not set, so the check is off"}
          </p>
        </div>
      </div>
      <div className="location-actions">
        <button type="button" className="btn ghost" disabled={Boolean(busy)} onClick={useHere}>
          {busy === "here" ? "Finding you…" : "Use my current location"}
        </button>
        {hasPoint && (
          <button
            type="button"
            className="btn ghost"
            disabled={Boolean(busy)}
            onClick={() => {
              update("locationLat", null);
              update("locationLng", null);
              setNote("Save to remove the café's point and turn the check off.");
            }}
          >
            Remove point
          </button>
        )}
        <button type="button" className="btn ghost" disabled={Boolean(busy) || !savedPoint} onClick={test}>
          {busy === "test" ? "Checking…" : "Test: am I inside?"}
        </button>
      </div>
      <p className="muted small">Stand inside the café when you tap &ldquo;Use my current location&rdquo;, then save.</p>
      {note && (
        <p className="small" role="status">
          {note}
        </p>
      )}
    </fieldset>
  );
}

function SettingsTab({ call, onSaved }) {
  const [form, setForm] = useState(null);
  // The settings as last saved, so the missing-details warning describes what guests see now.
  const [savedSettings, setSavedSettings] = useState(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    call("/api/admin/settings")
      .then((payload) => {
        if (!alive) return;
        setForm({ ...payload.settings, password: "", currentPassword: "" });
        setSavedSettings(payload.settings);
      })
      .catch((err) => {
        if (alive) setError(err.message);
      });
    return () => {
      alive = false;
    };
  }, [call]);

  // The save button shows a check for a moment after a save.
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (!justSaved) return;
    const timer = setTimeout(() => setJustSaved(false), 1500);
    return () => clearTimeout(timer);
  }, [justSaved]);

  const update = (key, value) => {
    setSaved(false);
    setForm((current) => ({ ...current, [key]: value }));
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = await call("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          cafeName: form.cafeName,
          serviceMode: form.serviceMode,
          tzOffsetMin: Number(form.tzOffsetMin),
          contactPhone: form.contactPhone,
          contactEmail: form.contactEmail,
          contactAddress: form.contactAddress,
          typicalWaitMin: form.typicalWaitMin === "" ? 0 : Number(form.typicalWaitMin),
          locationLat: form.locationLat ?? null,
          locationLng: form.locationLng ?? null,
          locationRadiusM: form.locationRadiusM === "" ? 150 : Number(form.locationRadiusM),
          locationCheck: form.locationCheck,
          // The current password is required by the server whenever a new one is sent, so a session
          // alone cannot change the credential.
          ...(form.password
            ? { password: form.password, currentPassword: form.currentPassword || "" }
            : {}),
        }),
      });
      setForm({ ...payload.settings, password: "", currentPassword: "" });
      setSavedSettings(payload.settings);
      setSaved(true);
      setJustSaved(true);
      if (onSaved) await onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (!form) return <p className="muted">{error || "Loading café settings…"}</p>;

  const offset = Number(form.tzOffsetMin);
  const offsets = BASE_OFFSETS.some((option) => option.value === offset)
    ? BASE_OFFSETS
    : [...BASE_OFFSETS, { value: offset, label: offsetLabel(offset) }].sort((a, b) => a.value - b.value);

  return (
    <section>
      <div className="board-head-row">
        <h1>Café setup</h1>
        <p className="muted small">One outlet, configured without touching code</p>
      </div>

      <PlanCard />

      {missingContactDetails(savedSettings).length > 0 && (
        <p className="setup-warning" role="status">
          <strong>Your guest pages have no {joinWords(missingContactDetails(savedSettings))} yet.</strong> About, Contact and
          the policy pages leave them out until you add them below. Payment providers check these pages for
          real contact details.
        </p>
      )}

      <form className="add-form" onSubmit={save}>
        <div className="add-grid">
          <label className="field">
            <span>Café name</span>
            <input
              required
              maxLength={60}
              value={form.cafeName}
              onChange={(event) => update("cafeName", event.target.value)}
              placeholder="Corner Cup Café"
            />
          </label>
          <label className="field">
            <span>Service style</span>
            <select value={form.serviceMode} onChange={(event) => update("serviceMode", event.target.value)}>
              <option value="tables">Table service — guests scan a table QR</option>
              <option value="counter">Counter — pickup numbers, no tables</option>
            </select>
          </label>
          <label className="field">
            <span>Café clock</span>
            <select value={offset} onChange={(event) => update("tzOffsetMin", Number(event.target.value))}>
              {offsets.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {savedSettings && offset !== Number(savedSettings.tzOffsetMin) && (
              <span className="muted small">This moves the start of the day for the board and Sales.</span>
            )}
          </label>
        </div>

        <div className="add-grid">
          <label className="field">
            <span>Phone</span>
            <input
              maxLength={32}
              value={form.contactPhone}
              onChange={(event) => update("contactPhone", event.target.value)}
              placeholder="+91 98765 43210"
            />
          </label>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              maxLength={120}
              value={form.contactEmail}
              onChange={(event) => update("contactEmail", event.target.value)}
              placeholder="hello@cornercup.in"
            />
          </label>
        </div>

        <label className="field">
          <span>Address</span>
          <input
            maxLength={200}
            value={form.contactAddress}
            onChange={(event) => update("contactAddress", event.target.value)}
            placeholder="12 Residency Road, Bengaluru 560025"
          />
        </label>

        <label className="field">
          <span>Usual wait for an order (minutes)</span>
          <input
            type="number"
            inputMode="numeric"
            min="0"
            max="120"
            step="1"
            value={form.typicalWaitMin ?? 0}
            onChange={(event) => update("typicalWaitMin", event.target.value)}
            aria-describedby="typical-wait-help"
          />
          <small id="typical-wait-help" className="muted small">
            Guests see &ldquo;usually ready in about this long&rdquo; while they wait. Leave at 0 to show no estimate.
          </small>
        </label>

        <LocationSettings form={form} update={update} saved={savedSettings} call={call} />

        <label className="field">
          <span>Change owner password</span>
          <input
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={100}
            value={form.password || ""}
            onChange={(event) => update("password", event.target.value)}
            placeholder="Leave blank to keep the current password"
          />
        </label>

        {form.password ? (
          <label className="field">
            <span>Current owner password</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={form.currentPassword || ""}
              onChange={(event) => update("currentPassword", event.target.value)}
              placeholder="Required to change the password"
            />
          </label>
        ) : null}

        {error && <p className="alert" role="alert">{error}</p>}
        {saved && <p className="muted small">Saved — the guest site picks this up straight away.</p>}

        <MotionButton type="submit" className="btn primary" arrow={false} status={saving ? "busy" : justSaved ? "done" : "idle"}>
          {saving ? "Saving…" : "Save café settings"}
        </MotionButton>
      </form>

      <p className="muted small">
        Guests reach this café at <strong>/c/{cafeSlug()}</strong> · staff sign in at{" "}
        <strong>/c/{cafeSlug()}/owner</strong>. Only this café's menu, orders and settings are visible
        behind that address.
      </p>
      <p className="muted small">
        Service style applies from the next order: table service needs a table QR, counter service gives every order a
        daily pickup number. Orders already placed keep the table or number they were taken with.
      </p>
      <p className="muted small">
        The name, phone, email and address appear across the guest site, including the policy pages payment providers
        review. Menu and tables live in their own tabs.
      </p>
    </section>
  );
}

// The 7am check: one tap per item for "today I have this / today I don't". Out-for-today items come
// back on their own after the café's midnight; the Menu tab's Sold out switch is the lasting one.
function TodayTab({ call }) {
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    call("/api/admin/menu")
      .then((payload) => setItems(payload.items))
      .catch((err) => setError(err.message));
  }, [call]);

  // The row flips the moment it is tapped; the save follows. If it fails, the list reloads as the server
  // has it and that row shows red for a moment.
  const flip = async (item) => {
    const available = !item.available;
    setFailed(null);
    setItems((list) => list.map((it) => (it.id === item.id ? { ...it, available, offToday: !available } : it)));
    try {
      await call(`/api/admin/menu/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify(available ? { available: true } : { available: false, today: true }),
      });
      setError("");
    } catch (err) {
      setError(`${item.name} wasn't saved: ${err.message}`);
      setFailed(item.id);
      call("/api/admin/menu")
        .then((payload) => setItems(payload.items))
        .catch(() => {});
    }
  };

  useEffect(() => {
    if (failed == null) return undefined;
    const timer = setTimeout(() => setFailed(null), 2000);
    return () => clearTimeout(timer);
  }, [failed]);

  const out = items ? items.filter((it) => !it.available).length : 0;
  return (
    <section>
      <div className="board-head-row">
        <h1>Today's menu</h1>
        <p className="muted small">
          {items ? (out ? `${out} out today` : "Everything is on") : ""} · resets at midnight
        </p>
      </div>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {!items && !error && <p className="muted">Loading menu…</p>}
      {items && !items.length && <p className="muted">No menu items yet. Add them in the Menu tab.</p>}
      {items && (
        <ul className="today-list">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`today-row${item.available ? "" : " off"}${failed === item.id ? " failed" : ""}`}
                onClick={() => flip(item)}
                aria-pressed={item.available}
                aria-label={`${item.name} available today`}
              >
                <span className="today-emoji" aria-hidden="true">
                  {item.emoji}
                </span>
                <span className="today-name">{item.name}</span>
                <span className="today-state">{item.available ? "Have it" : item.offToday ? "Out today" : "Sold out"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MenuTab({ call, csrfToken }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null);
  const [form, setForm] = useState({
    name: "",
    category: "Coffee",
    description: "",
    price: "",
    emoji: "🍽️",
    available: true,
    diet: "",
    serveInstantly: false,
  });
  const [saving, setSaving] = useState(false);
  // A ref is the synchronous guard: two submits in the same tick both see `saving === false` in the
  // closure, but only the first sees this latch closed.
  const savingRef = useRef(false);
  const [notice, setNotice] = useState("");
  const [editItem, setEditItem] = useState(null);
  // The editor has its own fields, so opening it leaves a half-typed Add form as it was.
  const [editForm, setEditForm] = useState(null);
  // The editor is rendered below the whole menu, so opening it must bring it on screen; otherwise Edit on
  // a long menu looks like it did nothing. Focus goes to the first field for keyboard users.
  const editFormRef = useRef(null);
  const editingId = editItem ? editItem.id : null;
  useEffect(() => {
    if (editingId === null || !editFormRef.current) return;
    const form = editFormRef.current;
    if (typeof form.scrollIntoView === "function") form.scrollIntoView({ behavior: "smooth", block: "start" });
    const first = form.querySelector("input");
    if (first) first.focus({ preventScroll: true });
  }, [editingId]);
  const [pendingImage, setPendingImage] = useState({});
  const [imageBusy, setImageBusy] = useState(null);
  // The picker itself is hidden, so it is opened by a real button. That keeps the control in the tab
  // order and gives it an accessible name; the map holds one input per row without querying the DOM.
  const pickers = useRef(new Map());
  // One polite live region for the whole tab, so a screen reader hears the outcome of the row you
  // acted on instead of 27 competing status nodes.
  const [announcement, setAnnouncement] = useState("");
  const openPicker = (item) => {
    const input = pickers.current.get(item.id);
    if (input) input.click();
  };

  const onPickImage = (item, file) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPendingImage((prev) => ({ ...prev, [item.id]: { file, url } }));
    setAnnouncement(`Photo ready to save for ${item.name}. Choose Save photo to keep it, or Cancel.`);
  };
  const cancelImage = (item) => {
    const pending = pendingImage[item.id];
    if (pending) URL.revokeObjectURL(pending.url);
    setPendingImage((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setAnnouncement(`Preview cancelled for ${item.name}. The current photo is unchanged.`);
  };
  const saveImage = async (item) => {
    const pending = pendingImage[item.id];
    if (!pending) return;
    setImageBusy(item.id);
    setError("");
    try {
      const form = new FormData();
      form.append("file", await shrinkPhoto(pending.file));
      // The photo is a credential-adjacent mutation like sign-out-everywhere, so it carries the same
      // CSRF proof the settings save does.
      await call(`/api/admin/menu/${item.id}/image`, {
        method: "POST",
        body: form,
        headers: { "x-csrf-token": csrfToken },
      });
      URL.revokeObjectURL(pending.url);
      setPendingImage((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      await load();
      setAnnouncement(`Photo saved for ${item.name}.`);
    } catch (err) {
      setError(err.message);
      setAnnouncement(`We couldn't save the photo for ${item.name}. ${err.message}`);
    } finally {
      setImageBusy(null);
    }
  };
  const removeImage = async (item) => {
    if (!window.confirm("Remove this photo? Guests will see the plain placeholder until you upload another.")) return;
    setImageBusy(item.id);
    setError("");
    try {
      await call(`/api/admin/menu/${item.id}/image`, {
        method: "DELETE",
        headers: { "x-csrf-token": csrfToken },
      });
      await load();
      setAnnouncement(`Custom photo removed from ${item.name}. Guests see the placeholder again.`);
    } catch (err) {
      setError(err.message);
      setAnnouncement(`We couldn't remove the photo for ${item.name}. ${err.message}`);
    } finally {
      setImageBusy(null);
    }
  };

  const load = useCallback(async () => {
    try {
      const payload = await call("/api/admin/menu");
      setItems(payload.items);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [call]);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(() => {
    const names = [];
    (items || []).forEach((item) => {
      if (!names.includes(item.category)) names.push(item.category);
    });
    return names;
  }, [items]);

  const toggle = async (item) => {
    setBusy(item.id);
    try {
      await call(`/api/admin/menu/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ available: !item.available }),
      });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Remove ${item.name} from the menu? Past orders keep their record.`)) return;
    setBusy(item.id);
    try {
      await call(`/api/admin/menu/${item.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const priceCentsFor = (value) => Math.round(Number(value) * 100);

  const startEdit = (item) => {
    setEditItem(item);
    setEditForm({
      name: item.name,
      category: item.category,
      description: item.description,
      price: (item.priceCents / 100).toFixed(2),
      emoji: item.emoji,
      available: item.available,
      diet: item.diet || "",
      serveInstantly: Boolean(item.serveInstantly),
    });
    setNotice("");
    setAnnouncement(`Editing ${item.name}.`);
  };

  const resetForm = (category = "Coffee") =>
    setForm({ name: "", category, description: "", price: "", emoji: "🍽️", available: true, diet: "", serveInstantly: false });

  const cancelEdit = () => {
    setEditItem(null);
    setNotice("");
    setAnnouncement("Edit cancelled. The menu is unchanged.");
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    // A double click or an Enter press while a save is in flight must not queue a second write.
    if (!editItem || savingRef.current) return;
    savingRef.current = true;

    const form = editForm;
    const name = form.name.trim();
    if (!name) {
      savingRef.current = false;
      setError("Give the item a name.");
      return;
    }
    if (name.length > 60) {
      savingRef.current = false;
      setError("The item name is too long (60 characters max).");
      return;
    }
    const priceCents = priceCentsFor(form.price);
    if (!form.price.trim() || !Number.isSafeInteger(priceCents) || priceCents <= 0) {
      savingRef.current = false;
      setError("Enter a price greater than zero, for example 120.00.");
      return;
    }
    if (priceCents > 1_000_000) {
      savingRef.current = false;
      setError("That price is too large (up to 10,000.00).");
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      await call(`/api/admin/menu/${editItem.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          category: form.category.trim() || "Menu",
          description: form.description.trim(),
          emoji: form.emoji.trim() || "🍽️",
          priceCents,
          // Only when the owner changed it: resending "off" would end an "Out today" item's midnight return.
          ...(form.available !== editItem.available ? { available: form.available } : {}),
          diet: form.diet || null,
          serveInstantly: form.serveInstantly,
        }),
      });
      setEditItem(null);
      await load();
      setNotice(`Saved ${name}. The customer menu and new orders now show the update.`);
      setAnnouncement(`Saved ${name}.`);
    } catch (err) {
      setError(err.message);
      setAnnouncement(`We couldn't save ${editItem.name}: ${err.message}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const addItem = async (event) => {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await call("/api/admin/menu", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          category: form.category,
          description: form.description,
          emoji: form.emoji,
          priceCents: priceCentsFor(form.price),
          diet: form.diet || null,
          serveInstantly: form.serveInstantly,
        }),
      });
      resetForm(form.category);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <section>
      <div className="board-head-row">
        <h1>Menu</h1>
        <p className="muted small">Toggle items off when they sell out</p>
      </div>

      {/* Announced, not just shown: a failed photo save used to be silent to a screen reader. */}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="muted small">{notice}</p>}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      {!items && <p className="muted">Loading menu…</p>}

      {items &&
        categories.map((category) => (
          <div key={category} className="menu-admin-group">
            <h2>{category}</h2>
            <ul className="admin-items">
              {items
                .filter((item) => item.category === category)
                .map((item) => (
                  <li key={item.id} className={`admin-item${item.available ? "" : " off"}`}>
                    <span className="menu-emoji small-emoji" aria-hidden="true">
                      {pendingImage[item.id] ? (
                        <img src={pendingImage[item.id].url} alt="" />
                      ) : item.hasCustomImage && item.imageUrl ? (
                        <img src={item.imageUrl} alt="" />
                      ) : (
                        placeholderInitial(item)
                      )}
                    </span>
                    <div className="admin-item-text">
                      <strong>
                        <DietMark diet={item.diet} />
                        {item.name}
                      </strong>
                      <p className="muted small">
                        {money(item.priceCents)} · {pendingImage[item.id] ? "Preview (not saved)" : item.hasCustomImage ? "Custom photo" : "No photo yet"}
                      </p>
                    </div>
                    {/* One group, so a narrow screen can move every row control onto its own line
                        instead of squeezing the item name into a sliver. */}
                    <div className="admin-item-actions">
                      <div className="admin-item-photo">
                        {pendingImage[item.id] ? (
                          <>
                            <button
                              type="button"
                              className="btn primary small-btn"
                              onClick={() => saveImage(item)}
                              disabled={imageBusy === item.id}
                            >
                              {imageBusy === item.id ? "Saving…" : "Save photo"}
                            </button>
                            <button
                              type="button"
                              className="btn ghost small-btn"
                              onClick={() => cancelImage(item)}
                              disabled={imageBusy === item.id}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn ghost small-btn"
                              onClick={() => openPicker(item)}
                              disabled={imageBusy === item.id || editItem !== null}
                              aria-label={`${item.hasCustomImage ? "Replace" : "Upload"} photo for ${item.name}`}
                            >
                              {imageBusy === item.id ? "Uploading…" : "Upload / Replace"}
                            </button>
                            {/* Opened by the button above. Hidden from the tab order and the
                                accessibility tree so the same action is not offered twice. */}
                            <input
                              ref={(node) => {
                                if (node) pickers.current.set(item.id, node);
                                else pickers.current.delete(item.id);
                              }}
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              hidden
                              tabIndex={-1}
                              aria-hidden="true"
                              disabled={imageBusy === item.id || editItem !== null}
                              onChange={(e) => {
                                const file = e.target.files && e.target.files[0];
                                if (file) onPickImage(item, file);
                                e.target.value = "";
                              }}
                            />
                            {item.hasCustomImage && (
                              <button
                                type="button"
                                className="btn ghost small-btn"
                                onClick={() => removeImage(item)}
                                disabled={imageBusy === item.id}
                                aria-label={`Remove photo from ${item.name}`}
                              >
                                Remove photo
                              </button>
                            )}
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn ghost small-btn"
                        onClick={() => startEdit(item)}
                        disabled={busy === item.id || editItem !== null}
                        aria-label={`Edit ${item.name}`}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={`switch${item.available ? " on" : ""}`}
                        onClick={() => toggle(item)}
                        disabled={busy === item.id || editItem !== null}
                        aria-pressed={item.available}
                        // A toggle's name says what it controls and aria-pressed says its state, so a
                        // screen reader hears "Masala Chai available, pressed" rather than an unnamed
                        // "Sold out" that could belong to any of the rows.
                        aria-label={`${item.name} available`}
                      >
                        <span />
                        <em>{item.available ? "Available" : "Sold out"}</em>
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => remove(item)}
                        disabled={busy === item.id || editItem !== null}
                        aria-label={`Delete ${item.name}`}
                      >
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
            </ul>
          </div>
        ))}

      {editItem ? (
        <form className="add-form" onSubmit={saveEdit} ref={editFormRef}>
          <h2>Edit item</h2>
          <p className="muted small">
            Save to update the customer menu and the price new orders pay. Orders already placed keep
            the name and price they were taken with. Cancel leaves the item unchanged.
          </p>
          <div className="add-grid">
            <label className="field">
              <span>Name</span>
              <input
                required
                value={editForm.name}
                onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                placeholder="Banana bread"
              />
            </label>
            <label className="field">
              <span>Category</span>
              <input
                value={editForm.category}
                onChange={(event) => setEditForm({ ...editForm, category: event.target.value })}
                list="category-options"
                placeholder="Something Sweet"
              />
              <datalist id="category-options">
                {categories.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <label className="field">
              <span>Price</span>
              <input
                required
                type="number"
                min="0.5"
                step="any"
                value={editForm.price}
                onChange={(event) => setEditForm({ ...editForm, price: event.target.value })}
                placeholder="120.00"
              />
            </label>
          <label className="field">
            <span>Food type</span>
            <select value={editForm.diet} onChange={(event) => setEditForm({ ...editForm, diet: event.target.value })}>
              <option value="">Not stated</option>
              <option value="veg">Veg (green mark)</option>
              <option value="nonveg">Non-veg (red mark)</option>
              <option value="egg">Egg (brown mark)</option>
            </select>
          </label>
          <label className="field">
            <span>Icon</span>
            <input
              value={editForm.emoji}
              onChange={(event) => setEditForm({ ...editForm, emoji: event.target.value })}
              maxLength={8}
            />
          </label>
        </div>
        <label className="field">
          <span>Description</span>
          <input
            value={editForm.description}
            onChange={(event) => setEditForm({ ...editForm, description: event.target.value })}
            placeholder="Toasted, with whipped butter"
          />
        </label>
        <label className="field">
          <span>Availability</span>
          <span className="muted small">
            <input
              type="checkbox"
              checked={editForm.available}
              onChange={(event) => setEditForm({ ...editForm, available: event.target.checked })}
            />{" "}
            {editForm.available ? "Available on the menu" : "Sold out"}
          </span>
        </label>
        <label className="field">
          <span>Serve instantly</span>
          <span className="muted small">
            <input
              type="checkbox"
              checked={editForm.serveInstantly}
              onChange={(event) => setEditForm({ ...editForm, serveInstantly: event.target.checked })}
            />{" "}
            Handed over straight away (no kitchen step). An order paid online with only these items is
            marked served at once.
          </span>
        </label>
        <div className="add-grid">
          <MotionButton type="submit" className="btn primary" arrow={false} status={saving ? "busy" : "idle"} disabled={editItem === null}>
            {saving ? "Saving…" : "Save changes"}
          </MotionButton>
          <button type="button" className="btn ghost" onClick={cancelEdit} disabled={saving}>
            Cancel
          </button>
        </div>
      </form>
      ) : (
        <form className="add-form" onSubmit={addItem}>
          <h2>Add an item</h2>
          <div className="add-grid">
            <label className="field">
              <span>Name</span>
              <input
                required
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="Banana bread"
              />
            </label>
            <label className="field">
              <span>Category</span>
              <input
                value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value })}
                list="category-options"
                placeholder="Something Sweet"
              />
              <datalist id="category-options">
                {categories.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <label className="field">
              <span>Price</span>
              <input
                required
                type="number"
                min="0.5"
                step="any"
                value={form.price}
                onChange={(event) => setForm({ ...form, price: event.target.value })}
                placeholder="120.00"
              />
            </label>
            <label className="field">
              <span>Food type</span>
              <select value={form.diet} onChange={(event) => setForm({ ...form, diet: event.target.value })}>
                <option value="">Not stated</option>
                <option value="veg">Veg (green mark)</option>
                <option value="nonveg">Non-veg (red mark)</option>
                <option value="egg">Egg (brown mark)</option>
              </select>
            </label>
            <label className="field">
              <span>Icon</span>
              <input
                value={form.emoji}
                onChange={(event) => setForm({ ...form, emoji: event.target.value })}
                maxLength={8}
              />
            </label>
          </div>
          <label className="field">
            <span>Description</span>
            <input
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder="Toasted, with whipped butter"
            />
          </label>
          <label className="field">
            <span>Serve instantly</span>
            <span className="muted small">
              <input
                type="checkbox"
                checked={form.serveInstantly}
                onChange={(event) => setForm({ ...form, serveInstantly: event.target.checked })}
              />{" "}
              Handed over straight away (no kitchen step). An order paid online with only these items is
              marked served at once.
            </span>
          </label>
          <MotionButton type="submit" className="btn primary" arrow={false} status={saving ? "busy" : "idle"}>
            {saving ? "Adding…" : "Add to menu"}
          </MotionButton>
        </form>
      )}

      <Suspense fallback={<p className="muted">Loading options…</p>}>
        <OptionsPanel call={call} />
      </Suspense>
    </section>
  );
}

// A counter (pickup) café has no tables, so it gets one code for /c/<slug>/menu instead of one per table.
// Scanning a table code in a pickup café used to end at "Send order" with "This café takes pickup
// orders — no table is needed."; the menu now treats such a visit as a pickup order, and this is the
// code to print instead. It has its own tab, in the place of Tables & QR; the printed sheet carries only
// the café name, "Scan to order" and the code.
function CounterQrCard({ cafe }) {
  const path = cafePath("/menu");
  const [url, setUrl] = useState("");
  const [code, setCode] = useState("");

  useEffect(() => {
    setUrl(`${window.location.origin}${path}`);
  }, [path]);

  useEffect(() => {
    if (!url) return undefined;
    let alive = true;
    QRCode.toDataURL(url, { margin: 1, width: 640, color: { dark: "#231713", light: "#ffffff" } })
      .then((value) => {
        if (alive) setCode(value);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [url]);

  // While printing, the body class tells the print styles to show the card alone (no heading, buttons or
  // notes). It is removed when the print dialog closes.
  const printSheet = () => {
    const body = window.document.body;
    const done = () => {
      body.classList.remove("printing-counter-qr");
      window.removeEventListener("afterprint", done);
    };
    body.classList.add("printing-counter-qr");
    window.addEventListener("afterprint", done);
    window.print();
  };

  return (
    <section className="counter-qr">
      <div className="board-head-row no-print">
        <h1>Counter QR code</h1>
        <p className="muted small">One code for the whole café — guests scan it to order for pickup</p>
      </div>

      <div className="table-tools counter-qr-tools no-print">
        <button type="button" className="btn ghost small-btn" onClick={printSheet}>
          Print sheet
        </button>
        {code ? (
          <a className="btn primary small-btn" href={code} download={`qr-counter-${cafeSlug() || "cafe"}.png`}>
            Download PNG
          </a>
        ) : (
          <button type="button" className="btn primary small-btn" disabled>
            Download PNG
          </button>
        )}
      </div>

      <article className="qr-card counter-qr-card" data-qr-url={url || undefined}>
        <h2>{cafe}</h2>
        <p className="counter-qr-cta">Scan to order</p>
        {code ? (
          <img src={code} alt={`QR code to order from ${cafe}`} className="qr-img" />
        ) : (
          <div className="qr-img skeleton" />
        )}
        <a className="url-note no-print" href={path} target="_blank" rel="noreferrer">
          /c/{cafeSlug()}/menu
        </a>
      </article>

      <p className="muted small no-print counter-qr-note">
        Table QR codes are only used for table service. Switch the service style to table service in Café setup and
        the Tables &amp; QR tab comes back with your existing tables.
      </p>
    </section>
  );
}

function TablesTab({ call }) {
  const [tables, setTables] = useState(null);
  const [codes, setCodes] = useState({});
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const load = useCallback(async () => {
    try {
      const payload = await call("/api/admin/tables");
      setTables(payload.tables);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [call]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!tables || !origin) return;
    let alive = true;
    (async () => {
      const entries = await Promise.all(
        tables.map(async (table) => {
          const url = await QRCode.toDataURL(`${origin}${cafePath(`/t/${table.id}`)}`, {
            margin: 1,
            width: 400,
            color: { dark: "#231713", light: "#ffffff" },
          });
          return [table.id, url];
        })
      );
      if (alive) setCodes(Object.fromEntries(entries));
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [tables, origin]);

  const [adding, setAdding] = useState(false);
  const addTable = async () => {
    setAdding(true);
    try {
      await call("/api/admin/tables", { method: "POST", body: JSON.stringify({}) });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setAdding(false);
    }
  };

  return (
    <section>
      <div className="board-head-row">
        <h1>Tables &amp; QR codes</h1>
        <p className="muted small">Print one code per table — it opens the menu for that table</p>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}
      <div className="table-tools no-print">
        <button type="button" className="btn ghost small-btn" onClick={() => window.print()}>
          Print sheet
        </button>
        <button type="button" className="btn primary small-btn" onClick={addTable} disabled={adding}>
          {adding ? "Adding…" : "Add a table"}
        </button>
      </div>

      {!tables && <p className="muted">Loading tables…</p>}

      <div className="qr-grid">
        {(tables || []).map((table) => (
          <article key={table.id} className="qr-card">
            <h2>{table.label}</h2>
            {codes[table.id] ? (
              <img src={codes[table.id]} alt={`QR code for ${table.label}`} className="qr-img" />
            ) : (
              <div className="qr-img skeleton" />
            )}
            <p className="muted small">{table.seats} seats</p>
            <a
              className="btn ghost small-btn no-print"
              href={codes[table.id] || "#"}
              download={`qr-${table.label.toLowerCase().replace(/\s+/g, "-")}.png`}
            >
              Download PNG
            </a>
            <a
              className="url-note no-print"
              href={cafePath(`/t/${table.id}`)}
              target="_blank"
              rel="noreferrer"
            >
              /c/{cafeSlug()}/t/{table.id}
            </a>
          </article>
        ))}
      </div>
    </section>
  );
}
// Second factor and session inventory. Both are credential surfaces, so every mutation here proves the
// current password (or the factor itself) and the server bumps the credential version: sessions that
// existed before the change are dead afterwards, which is the point.
function SecurityTab({ call, onSignOut }) {
  const [state, setState] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [enrollment, setEnrollment] = useState(null);
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [regenPassword, setRegenPassword] = useState("");
  const [regenCode, setRegenCode] = useState("");
  const [copied, setCopied] = useState(false);
  // Turning two-factor on or off ends every session, this one included: reloading would sign out and
  // take the recovery codes off screen, so the owner signs in again when ready.
  const [sessionEnded, setSessionEnded] = useState(false);

  // The plaintext set is never stored, so a refresh loses it for good. Warn before a tab close or
  // reload while the codes are still on screen, instead of letting the owner lose them silently.
  useEffect(() => {
    if (recoveryCodes.length === 0) return undefined;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [recoveryCodes.length]);

  const load = useCallback(async () => {
    const [mfa, list] = await Promise.all([call("/api/admin/mfa"), call("/api/admin/sessions")]);
    setState(mfa);
    setSessions((list && list.sessions) || []);
  }, [call]);

  useEffect(() => {
    let alive = true;
    load().catch((err) => {
      if (alive) setError(err.message);
    });
    return () => {
      alive = false;
    };
  }, [load]);

  const run = async (work) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const enroll = () =>
    run(async () => {
      const payload = await call("/api/admin/mfa/enroll", {
        method: "POST",
        body: JSON.stringify({ currentPassword: password }),
      });
      setEnrollment(payload);
      setNotice("Add the secret to your authenticator app, then enter a generated code to switch it on.");
    });

  const confirm = () =>
    run(async () => {
      const payload = await call("/api/admin/mfa/confirm", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      setRecoveryCodes((payload && payload.recoveryCodes) || []);
      setEnrollment(null);
      setPassword("");
      setCode("");
      setNotice("Two-factor sign-in is on. Store the recovery codes, then sign in again.");
      setState((current) => ({ ...current, enabled: true, recoveryCodesRemaining: ((payload && payload.recoveryCodes) || []).length }));
      setSessionEnded(true);
    });

  const disable = () =>
    run(async () => {
      await call("/api/admin/mfa/disable", {
        method: "POST",
        body: JSON.stringify({ currentPassword: password, code }),
      });
      setPassword("");
      setCode("");
      setNotice("Two-factor sign-in is off. Sign in again with your password.");
      setState((current) => ({ ...current, enabled: false }));
      setSessionEnded(true);
    });

  const regenerate = () =>
    run(async () => {
      const payload = await call("/api/admin/mfa/recovery-regenerate", {
        method: "POST",
        body: JSON.stringify({ currentPassword: regenPassword, code: regenCode }),
      });
      setRecoveryCodes((payload && payload.recoveryCodes) || []);
      setRegenPassword("");
      setRegenCode("");
      setConfirmRegenerate(false);
      setCopied(false);
      setNotice(
        "New recovery codes issued. Every previous code has stopped working, and these are shown only now."
      );
      await load();
    });

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setCopied(true);
    } catch {
      setError("Couldn't copy automatically. Select the codes and copy them by hand.");
    }
  };

  const cancelRegenerate = () => {
    setConfirmRegenerate(false);
    setRegenPassword("");
    setRegenCode("");
  };

  const revoke = (id) =>
    run(async () => {
      await call(`/api/admin/sessions/${id}/revoke`, { method: "POST" });
      await load();
    });

  if (!state) return <p className="muted">{error || "Loading security settings…"}</p>;

  return (
    <section>
      <div className="board-head-row">
        <h1>Security</h1>
        <p className="muted small">Two-factor sign-in and the devices signed into this café</p>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}
      {notice && <p className="muted small">{notice}</p>}
      {sessionEnded && (
        <button type="button" className="btn primary small-btn" onClick={onSignOut}>
          Done, sign in again
        </button>
      )}

      {state.managed ? (
        <p className="muted small">
          This café signs in with a managed identity, so its second factor is enforced by the provider,
          not here.
        </p>
      ) : !state.available ? (
        <p className="muted small">
                    Two-factor sign-in isn't configured on this deployment yet. It needs a dedicated MFA_ENC_KEY
          (32 random bytes, base64url) set as a Worker secret.
        </p>
      ) : state.enabled ? (
        <div className="add-form">
          <h2 className="small">Two-factor is on</h2>
          <p className="muted small">
            {state.recoveryCodesRemaining} recovery code
            {state.recoveryCodesRemaining === 1 ? "" : "s"} left. Turning it off needs your password and
            a current code.
          </p>
          <label className="field">
            <span>Current owner password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <label className="field">
            <span>Authenticator or recovery code</span>
            <input
              type="text"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="123456 or ABCD-EFGH"
            />
          </label>
          <button type="button" className="btn ghost" onClick={disable} disabled={busy || !password || !code}>
            {busy ? "Working…" : "Turn off two-factor"}
          </button>
        </div>
      ) : enrollment ? (
        <div className="add-form">
          <h2 className="small">Confirm the authenticator</h2>
          <p className="muted small">
            Type this secret into your authenticator app (or open the link below), then enter the
            6-digit code it shows.
          </p>
          <p className="url-note" style={{ wordBreak: "break-all" }}>
            {enrollment.secret}
          </p>
          <p className="muted small">
            <a href={enrollment.otpauth} rel="noreferrer">
              Open in your authenticator app
            </a>
          </p>
          <label className="field">
            <span>Code from the app</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="123456"
            />
          </label>
          <button type="button" className="btn primary" onClick={confirm} disabled={busy || code.length < 6}>
            {busy ? "Checking…" : "Turn on two-factor"}
          </button>
        </div>
      ) : (
        <div className="add-form">
          <h2 className="small">Two-factor is off</h2>
          <p className="muted small">
            A password alone opens this café's board. Turning this on adds a 6-digit code from an
            authenticator app and signs out every other device.
          </p>
          <label className="field">
            <span>Current owner password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button type="button" className="btn primary" onClick={enroll} disabled={busy || !password}>
            {busy ? "Starting…" : "Set up two-factor"}
          </button>
        </div>
      )}

      {state.enabled && (
        <div className="add-form">
          <h2 className="small">Recovery codes</h2>
          <p className="muted small">
            {state.recoveryCodesRemaining} recovery code
            {state.recoveryCodesRemaining === 1 ? "" : "s"} left. Each works once instead of your
            authenticator. Replacing the set invalidates every previous code, so any copy you have
            saved stops working immediately.
          </p>
          {!confirmRegenerate ? (
            <button
              type="button"
              className="btn ghost"
              onClick={() => setConfirmRegenerate(true)}
              disabled={busy}
            >
              Replace recovery codes
            </button>
          ) : (
            <>
              <p className="muted small">
                This can't be undone. Enter your current password and the code from your authenticator
                to confirm.
              </p>
              <label className="field">
                <span>Current owner password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={regenPassword}
                  onChange={(event) => setRegenPassword(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Code from the app</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={regenCode}
                  onChange={(event) => setRegenCode(event.target.value)}
                  placeholder="123456"
                />
              </label>
              <p className="table-tools">
                <button
                  type="button"
                  className="btn primary"
                  onClick={regenerate}
                  disabled={busy || !regenPassword || regenCode.length < 6}
                >
                  {busy ? "Replacing…" : "Confirm and replace"}
                </button>{" "}
                <button type="button" className="btn ghost" onClick={cancelRegenerate} disabled={busy}>
                  Cancel
                </button>
              </p>
            </>
          )}
        </div>
      )}

      {recoveryCodes.length > 0 && (
        <div className="add-form">
          <h2 className="small">Recovery codes</h2>
          <p className="muted small">
            Each code works once, in place of an authenticator code. This is the only time they are
            shown: save them somewhere safe before leaving or refreshing this screen. They are not
            stored anywhere they can be shown again.
          </p>
          <ul className="url-note">
            {recoveryCodes.map((value) => (
              <li key={value}>{value}</li>
            ))}
          </ul>
          <button type="button" className="btn ghost small-btn" onClick={copyCodes}>
            {copied ? "Copied" : "Copy codes"}
          </button>
        </div>
      )}

      <h2 className="small">Signed-in devices</h2>
      {sessions.length === 0 ? (
        <p className="muted small">No live sessions.</p>
      ) : (
        <ul className="url-note">
          {sessions.map((session) => (
            <li key={session.id}>
              {session.id} · started {new Date(session.created).toLocaleString()} · expires{" "}
              {new Date(session.expires).toLocaleTimeString()}
              {session.current ? (
                <> · this device</>
              ) : (
                <>
                  {" "}
                  <button
                    type="button"
                    className="btn ghost small-btn"
                    onClick={() => revoke(session.id)}
                    disabled={busy}
                  >
                    End
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">
        <button type="button" className="btn ghost small-btn" onClick={onSignOut}>
          Sign out of this device
        </button>
      </p>
    </section>
  );
}

// "address, phone number and email address"
function joinWords(words) {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// ------------------------------------------------------------------------------------------- sales

const SALES_PERIODS = [
  ["day", "Day"],
  ["month", "Month"],
  ["year", "Year"],
];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The same day, month or year written for another period ("2026-12-02" → "2026-12" → "2026").
function salesDateFor(from, to, value) {
  if (!value) return "";
  const full = from === "day" ? value : from === "month" ? `${value}-01` : `${value}-01-01`;
  return to === "day" ? full : to === "month" ? full.slice(0, 7) : full.slice(0, 4);
}

// "5–6 PM", "11 AM–12 PM", "12–1 AM": the hour a day's busiest bucket covers.
function hourRange(hour) {
  const half = (h) => (h % 24 < 12 ? "AM" : "PM");
  const twelve = (h) => h % 12 || 12;
  const next = hour + 1;
  return half(hour) === half(next) ? `${twelve(hour)}–${twelve(next)} ${half(hour)}` : `${twelve(hour)} ${half(hour)}–${twelve(next)} ${half(next)}`;
}

function busiestLabel(period, date, key) {
  if (period === "day") return hourRange(key);
  if (period === "month") return `${key} ${MONTH_NAMES[Number(date.slice(5, 7)) - 1]}`;
  return MONTH_NAMES[key - 1];
}

function salesBucketLabel(period, key) {
  if (period === "day") return `${String(key).padStart(2, "0")}:00`;
  if (period === "year") return MONTH_NAMES[key - 1];
  return String(key);
}

function salesTitle(period, value) {
  if (!value) return "";
  if (period === "day") {
    return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  if (period === "month") return `${MONTH_NAMES[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}`;
  return value;
}

// Owner sales for a day, month or year, from GET /api/admin/sales (paid orders only; unpaid shown apart).
// The report's numbers count up from zero the first time they come into view (once per page load).
// Reduced motion, or a browser without IntersectionObserver, shows the final number straight away.
let reportCounted = false;
function CountUp({ value, format = money }) {
  const ref = useRef(null);
  const [shown, setShown] = useState(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reportCounted || !el || typeof IntersectionObserver === "undefined" || still) return;
    setShown(0);
    let frame = 0;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      reportCounted = true;
      const start = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - start) / 900);
        setShown(t < 1 ? Math.round(value * (1 - Math.pow(1 - t, 3))) : null);
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      setShown(null);
    };
  }, [value]);
  return <span ref={ref}>{format(shown ?? value)}</span>;
}

function SalesTab({ call }) {
  const [period, setPeriod] = useState("day");
  // Empty until the first answer: the server picks "today" in the café's own time zone.
  const [date, setDate] = useState("");
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  // Only the latest request may fill the screen: a slow answer for the previous day must not land
  // over the one just asked for. `today` is the café's date from the first answer.
  const loadSeq = useRef(0);
  const today = useRef("");

  const load = useCallback(async () => {
    const mine = ++loadSeq.current;
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ period, ...(date ? { date } : {}) });
      const next = await call(`/api/admin/sales?${query}`);
      if (mine !== loadSeq.current) return;
      if (!date && period === "day") today.current = next.date;
      setReport(next);
    } catch (err) {
      // A signed-out session is handled by call(); anything else is temporary, so offer a retry.
      if (mine === loadSeq.current) setError(err.message || "We couldn't load your sales.");
    } finally {
      if (mine === loadSeq.current) setLoading(false);
    }
  }, [call, period, date]);

  useEffect(() => {
    load();
    if (period !== "day" || (date && date !== today.current)) return undefined;
    const timer = setInterval(load, 60 * 1000);
    return () => clearInterval(timer);
  }, [load, period, date]);

  const shown = date || (report && report.period === period ? report.date : "");
  const choosePeriod = (next) => {
    if (next === period) return;
    setDate(salesDateFor(period, next, shown));
    setPeriod(next);
  };
  const step = (by) => shown && setDate(shiftSalesDate(period, shown, by));
  const pick = (value) => {
    const ok = period === "day" ? /^\d{4}-\d{2}-\d{2}$/ : period === "month" ? /^\d{4}-\d{2}$/ : /^\d{4}$/;
    if (ok.test(value)) setDate(value);
  };

  const slug = cafeSlug();
  const csvHref =
    slug && shown
      ? `/api/cafes/${encodeURIComponent(slug)}/admin/sales.csv?${new URLSearchParams({ period, date: shown })}`
      : null;
  const current = report && report.period === period && (!date || report.date === date) ? report : null;
  const max = current ? Math.max(1, ...current.series.map((b) => b.salesCents)) : 1;

  return (
    <section className="sales" aria-labelledby="sales-title">
      <div className="board-head-row">
        <h1 id="sales-title">Sales</h1>
        <p className="muted small">Paid orders only, by your café&apos;s date. Unpaid orders are shown apart.</p>
      </div>

      <div className="sales-controls">
        <div className="owner-tabs" role="group" aria-label="Report period">
          {SALES_PERIODS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={period === key}
              className={period === key ? "active" : ""}
              onClick={() => choosePeriod(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="sales-nav">
          <button type="button" className="btn ghost small-btn" onClick={() => step(-1)} disabled={!shown} aria-label={`Previous ${period}`}>
            ←
          </button>
          <label className="sales-pick">
            <span className="sr-only">{period === "day" ? "Date" : period === "month" ? "Month" : "Year"}</span>
            {period === "year" ? (
              <input type="number" min="2000" max="2100" value={shown} onChange={(e) => pick(e.target.value)} />
            ) : (
              <input type={period === "day" ? "date" : "month"} value={shown} onChange={(e) => pick(e.target.value)} />
            )}
          </label>
          <button type="button" className="btn ghost small-btn" onClick={() => step(1)} disabled={!shown} aria-label={`Next ${period}`}>
            →
          </button>
        </div>
        {csvHref && (
          <a className="btn ghost small-btn" href={csvHref} download>
            Download CSV
          </a>
        )}
      </div>

      {error ? (
        <div className="alert" role="alert">
          <p>{error}</p>
          <button type="button" className="btn ghost small-btn" onClick={load}>
            Retry
          </button>
        </div>
      ) : !current ? (
        <p className="muted" aria-busy="true">
          Loading sales…
        </p>
      ) : (
        <div aria-busy={loading || undefined}>
          <p className="sales-total">
            <span className="muted small">{salesTitle(period, current.date)}</span>
            <strong><CountUp value={current.salesCents} /></strong>
            {current.trendPct === undefined ? null : (
              <span className={`sales-trend${current.trendPct > 0 ? " up" : current.trendPct < 0 ? " down" : ""}`}>
                {current.trendPct === null
                  ? "no comparison"
                  : `${current.trendPct > 0 ? "+" : ""}${current.trendPct}% vs previous ${period}`}
              </span>
            )}
          </p>

          <div className="stat-strip">
            <div className="stat">
              <span>Orders</span>
              <strong><CountUp value={current.orders} format={String} /></strong>
              <em>paid</em>
            </div>
            <div className="stat">
              <span>Average bill</span>
              <strong><CountUp value={current.averageCents} /></strong>
            </div>
            <div className="stat">
              <span>Online</span>
              <strong><CountUp value={current.onlineCents} /></strong>
              <em>UPI</em>
            </div>
            <div className="stat">
              <span>At the counter</span>
              <strong><CountUp value={current.counterCents} /></strong>
              <em>marked by staff</em>
            </div>
            <div className={`stat${current.unpaidCents ? " warn" : ""}`}>
              <span>Still unpaid</span>
              <strong><CountUp value={current.unpaidCents} /></strong>
              <em>
                {current.unpaidOrders} {current.unpaidOrders === 1 ? "order" : "orders"}, not in sales
              </em>
            </div>
          </div>

          {current.orders === 0 ? (
            <p className="muted sales-empty">No sales in this period yet.</p>
          ) : (
            <>
              <h2 className="sales-h2">{period === "day" ? "By hour" : period === "month" ? "By day" : "By month"}</h2>
              {current.busiest && (
                <p className="sales-busiest">
                  Busiest: {busiestLabel(period, current.date, current.busiest.key)} · {money(current.busiest.salesCents)} ·{" "}
                  {current.busiest.orders} {current.busiest.orders === 1 ? "order" : "orders"}
                </p>
              )}
              <ol className={`sales-chart sales-chart-${period}`} aria-label="Sales by period">
                {current.series.map((b) => (
                  <li key={b.key} title={`${salesBucketLabel(period, b.key)}: ${money(b.salesCents)}`}>
                    <span className="sales-bar" style={{ height: `${Math.round((b.salesCents / max) * 100)}%` }} aria-hidden="true" />
                    <span className="sales-bar-label" aria-hidden="true">
                      {salesBucketLabel(period, b.key)}
                    </span>
                    <span className="sr-only">
                      {salesBucketLabel(period, b.key)}: {money(b.salesCents)}, {b.orders} {b.orders === 1 ? "order" : "orders"}
                    </span>
                  </li>
                ))}
              </ol>

              <h2 className="sales-h2">Top sellers</h2>
              <ol className="sales-top">
                {current.topItems.map((item, index) => (
                  <li key={`${item.name}:${index}`}>
                    <span>{item.name}</span>
                    <span className="muted small">× {item.qty}</span>
                    <strong>{money(item.revenueCents)}</strong>
                  </li>
                ))}
              </ol>
              {current.topOptions && current.topOptions.length > 0 && (
                <>
                  <h2 className="sales-h2">Top options</h2>
                  <ol className="sales-top">
                    {current.topOptions.map((option) => (
                      <li key={`${option.group}:${option.name}`}>
                        <span>
                          {option.name} <span className="muted small">· {option.group}</span>
                        </span>
                        <span className="muted small">× {option.qty}</span>
                        <strong>{option.sharePct}%</strong>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
