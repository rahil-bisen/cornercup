import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.js";
import { useSessionCheck } from "../lib/sessionCheck.js";
import ReconnectNotice from "../components/ReconnectNotice.jsx";
import { MotionButton } from "../components/MotionButton.jsx";

// The console behind OPERATOR_PASSWORD. It is the only screen that sees every tenant at once, so it
// never trusts the café slug in the address bar: the server checks the operator session itself.
export default function Operator() {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [totpRequired, setTotpRequired] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [csrfToken, setCsrfToken] = useState("");

  // The console is its own screen: without this the browser tab keeps whatever title the page the
  // operator arrived from had set.
  useEffect(() => {
    document.title = "Operator console";
  }, []);

  // Asked on load and every ten minutes. Only a 401/403 signs the console out; a timeout, a 5xx or a
  // dropped connection shows "Reconnecting…" and retries.
  const { session, setSession, reconnecting } = useSessionCheck("/api/operator/session", (payload) =>
    setCsrfToken(payload && payload.csrfToken ? payload.csrfToken : "")
  );

  // The signed-out answer says whether this console also asks for an authenticator code.
  useEffect(() => {
    if (session !== "out") return undefined;
    let live = true;
    fetch("/api/operator/session", { credentials: "same-origin" })
      .then((res) => res.json())
      .then((body) => live && setTotpRequired(Boolean(body && body.totpRequired)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [session]);

  const signIn = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const payload = await api("/api/operator/login", { method: "POST", body: JSON.stringify(totpRequired ? { password, code } : { password }) });
      setPassword("");
      setCode("");
      setCsrfToken(payload && payload.csrfToken ? payload.csrfToken : "");
      setSession("in");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    try {
      await api("/api/operator/logout", { method: "POST" });
    } catch {
      /* the screen clearing is what matters */
    }
    setCsrfToken("");
    setSession("out");
  };

  const signOutEverywhere = async () => {
    const confirmed = window.confirm(
      "Sign out everywhere?\n\nEvery device signed into the operator console will be signed out. This screen stays signed in."
    );
    if (!confirmed) return;
    try {
      await api("/api/operator/logout-all", { method: "POST", headers: { "x-csrf-token": csrfToken } });
      const payload = await api("/api/operator/session");
      setCsrfToken(payload && payload.csrfToken ? payload.csrfToken : "");
    } catch (err) {
      window.alert(err && err.message ? err.message : "We couldn't sign the other devices out.");
    }
  };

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
    return (
      <main className="login-wrap">
        <form className="login-card" onSubmit={signIn}>
          <span className="brand-mark" aria-hidden="true">
            ☕
          </span>
          <h1>Operator console</h1>
          <p className="muted small">Sign in to add a café to this deployment.</p>
          <label className="field">
            <span>Operator password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoFocus
            />
          </label>
          {totpRequired && (
            <label className="field">
              <span>Authenticator code</span>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                placeholder="6 digits"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </label>
          )}
          {error && <p className="alert" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={busy || password.length === 0 || (totpRequired && code.trim().length < 6)}>
            {busy ? "Checking…" : "Sign in"}
          </button>
          {/* There is no public café list — "/" opens the primary café's customer menu — so this
              link says where it actually goes. The list itself stays behind operator sign-in. */}
          <Link className="muted small center" to="/">
            Go to main café site
          </Link>
        </form>
      </main>
    );
  }

  return (
    <>
      {reconnecting && <ReconnectNotice />}
      <OperatorShell onSignOut={signOut} onSignOutEverywhere={signOutEverywhere} csrfToken={csrfToken} onCsrfToken={setCsrfToken} />
    </>
  );
}

function OperatorShell({ onSignOut, onSignOutEverywhere, csrfToken, onCsrfToken }) {
  const [cafes, setCafes] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState("");
  const [reveal, setReveal] = useState(null);
  const [copied, setCopied] = useState(false);
  const [archived, setArchived] = useState([]);
  // The café being archived or deleted, and what the operator has typed to confirm it.
  const [confirming, setConfirming] = useState(null);
  const [typed, setTyped] = useState("");
  const [removing, setRemoving] = useState(false);
  const [form, setForm] = useState({
    name: "",
    slug: "",
    password: "",
    serviceMode: "tables",
    tables: 0,
  });

  const load = useCallback(async () => {
    try {
      const payload = await api("/api/operator/cafes");
      setCafes(payload.cafes || []);
      setArchived(payload.archived || []);
      setError("");
    } catch (err) {
      if (err.status === 401) onSignOut();
      else setError(err.message);
    }
  }, [onSignOut]);

  useEffect(() => {
    load();
  }, [load]);

  // The header action stays on this page. The only café list is the section below, and "/" is the
  // primary café's customer menu, so the button refreshes the list and brings it into view instead of
  // navigating away. Focus moves too, so a keyboard or screen-reader user lands on the list.
  const cafesSection = useRef(null);
  const showCafes = () => {
    load();
    const section = cafesSection.current;
    if (!section) return;
    if (typeof section.scrollIntoView === "function") {
      section.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if (typeof section.focus === "function") section.focus({ preventScroll: true });
  };

  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const create = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const payload = await api("/api/operator/cafes", {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
        body: JSON.stringify({
          name: form.name,
          slug: form.slug || undefined,
          password: form.password,
          serviceMode: form.serviceMode,
          tables: Number(form.tables),
        }),
      });
      setNotice(`${payload.cafe.name} is ready at ${payload.cafe.url}`);
      setForm({ name: "", slug: "", password: "", serviceMode: "tables", tables: 0 });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // The reset is a sensitive POST, so it carries the CSRF token the console was issued. The response
  // hands back a fresh one, which replaces the spent token for the next action.
  const resetPassword = async (slug) => {
    setResetting(slug);
    setError("");
    setNotice("");
    setReveal(null);
    setCopied(false);
    try {
      const payload = await api(`/api/operator/cafes/${encodeURIComponent(slug)}/reset-password`, {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
        body: JSON.stringify({}),
      });
      if (payload && payload.csrfToken) onCsrfToken(payload.csrfToken);
      setReveal({ slug: payload.slug, name: payload.name, password: payload.password });
      setNotice(
        `Password reset for ${payload.name || payload.slug}. Everyone signed in to that café was signed out.`
      );
      await load();
    } catch (err) {
      if (err.status === 401) {
        onSignOut();
        return;
      }
      setError(err.message);
    } finally {
      setResetting("");
    }
  };

  // Archive and permanent delete each need the operator to type a phrase that names the café, so a
  // slip of the mouse on the wrong row cannot remove anything. Restore is undoing an archive and
  // needs no phrase; the server still checks the slug it is sent.
  const startRemoval = (kind, cafe) => {
    setConfirming({ kind, slug: cafe.slug, name: cafe.name });
    setTyped("");
    setError("");
    setNotice("");
  };
  const phraseFor = (pending) => (pending.kind === "delete" ? `delete ${pending.slug}` : pending.slug);

  const removal = async (kind, slug, confirmDelete) => {
    setRemoving(true);
    setError("");
    setNotice("");
    try {
      const path = `/api/operator/cafes/${encodeURIComponent(slug)}`;
      const payload = await api(kind === "delete" ? path : `${path}/${kind}`, {
        method: kind === "delete" ? "DELETE" : "POST",
        headers: { "x-csrf-token": csrfToken },
        body: JSON.stringify(kind === "delete" ? { confirmSlug: slug, confirmDelete } : { confirmSlug: slug }),
      });
      setConfirming(null);
      setTyped("");
      if (kind === "archive") {
        setNotice(`${slug} is archived. Its pages now show "Café not found" and its owners were signed out.`);
      } else if (kind === "restore") {
        setNotice(`${slug} is back. Its owners need to sign in again.`);
      } else {
        setNotice(
          payload && payload.photosLeft
            ? `${slug} was deleted. ${payload.photosLeft} photo(s) couldn't be removed from storage.`
            : `${slug} and all of its data were deleted.`
        );
      }
      await load();
    } catch (err) {
      if (err.status === 401) {
        onSignOut();
        return;
      }
      setError(err.message);
    } finally {
      setRemoving(false);
    }
  };

  const copyPassword = async () => {
    if (!reveal) return;
    try {
      await navigator.clipboard.writeText(reveal.password);
      setCopied(true);
    } catch {
      setError("Copy didn't work here — select the password and copy it by hand.");
    }
  };

  return (
    <div className="admin">
      <header className="admin-top">
        <div className="admin-brand">
          <span className="brand-mark small" aria-hidden="true">
            ☕
          </span>
          <div>
            <strong>Operator console</strong>
            <p className="muted small">{cafes ? `${cafes.length} ${cafes.length === 1 ? "café" : "cafés"} on this deployment` : "Loading…"}</p>
          </div>
        </div>
        <div className="admin-top-actions">
          <button type="button" className="btn ghost small-btn" onClick={showCafes}>
            Café list
          </button>
          <button type="button" className="btn ghost small-btn" onClick={onSignOut}>
            Sign out
          </button>
          <button type="button" className="btn ghost small-btn" onClick={onSignOutEverywhere}>
            Sign out everywhere
          </button>
        </div>
      </header>

      <div className="admin-body">
        <section ref={cafesSection} tabIndex={-1} aria-label="Cafés on this deployment">
          <div className="board-head-row">
            <h1>Cafés</h1>
            <p className="muted small">Each café has its own menu, orders and owner password</p>
          </div>

          {error && <p className="alert" role="alert">{error}</p>}
          {notice && <p className="muted small">{notice}</p>}
          {!cafes && <p className="muted">Loading cafés…</p>}

          <div className="table-grid cafe-grid">
            {(cafes || []).map((cafe) => (
              <div key={cafe.slug} className="table-chip">
                <Link className="table-chip-link" to={`/c/${cafe.slug}/owner`}>
                  <span>{cafe.name}</span>
                  <small>
                    /c/{cafe.slug} · {cafe.menuCount} items · {cafe.openCount} open
                  </small>
                </Link>
                <button
                  type="button"
                  className="btn ghost small-btn"
                  onClick={() => resetPassword(cafe.slug)}
                  disabled={resetting === cafe.slug}
                >
                  {resetting === cafe.slug ? "Resetting…" : "Reset password"}
                </button>
                {cafe.primary ? (
                  <small className="muted" title="The bare web address opens this café, so it can't be removed.">
                    Main café
                  </small>
                ) : (
                  <button
                    type="button"
                    className="btn ghost small-btn danger"
                    onClick={() => startRemoval("archive", cafe)}
                    disabled={removing}
                  >
                    Remove café
                  </button>
                )}
              </div>
            ))}
          </div>

          {confirming && (
            <form
              className="reset-reveal"
              aria-label={confirming.kind === "delete" ? "Delete café permanently" : "Remove café"}
              onSubmit={(event) => {
                event.preventDefault();
                if (typed.trim().toLowerCase() !== phraseFor(confirming)) return;
                removal(confirming.kind, confirming.slug, typed.trim().toLowerCase());
              }}
            >
              {confirming.kind === "delete" ? (
                <>
                  <strong>Delete {confirming.name} permanently?</strong>
                  <p className="small">
                    This deletes its menu, photos, tables, orders, owner accounts and sessions. It can't be
                    undone.
                  </p>
                </>
              ) : (
                <>
                  <strong>Remove {confirming.name}?</strong>
                  <p className="small">
                    The café is archived: guests see "Café not found", its owners are signed out and can't
                    sign in. Its data is kept, and you can restore it from "Archived cafés".
                  </p>
                </>
              )}
              <label className="field">
                <span>
                  Type <code>{phraseFor(confirming)}</code> to confirm
                </span>
                <input
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                />
              </label>
              <div className="reset-reveal-actions">
                <button
                  type="submit"
                  className="btn small-btn danger"
                  disabled={removing || typed.trim().toLowerCase() !== phraseFor(confirming)}
                >
                  {removing ? "Working…" : confirming.kind === "delete" ? "Delete permanently" : "Archive café"}
                </button>
                <button
                  type="button"
                  className="btn ghost small-btn"
                  onClick={() => {
                    setConfirming(null);
                    setTyped("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {archived.length > 0 && (
            <section aria-label="Archived cafés" className="archived-cafes">
              <h2>Archived cafés</h2>
              <p className="muted small">Hidden from guests and owners. Their data is kept until you delete it.</p>
              <div className="table-grid cafe-grid">
                {archived.map((cafe) => (
                  <div key={cafe.slug} className="table-chip">
                    <span className="table-chip-link">
                      <span>{cafe.name}</span>
                      <small>
                        /c/{cafe.slug} · {cafe.menuCount} items · {cafe.orderCount} orders
                      </small>
                    </span>
                    <button
                      type="button"
                      className="btn ghost small-btn"
                      onClick={() => removal("restore", cafe.slug)}
                      disabled={removing}
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      className="btn ghost small-btn danger"
                      onClick={() => startRemoval("delete", cafe)}
                      disabled={removing}
                    >
                      Delete permanently
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {reveal && (
            <div className="reset-reveal">
              <strong>New owner password for {reveal.name || reveal.slug}</strong>
              <code>{reveal.password}</code>
              <div className="reset-reveal-actions">
                <button type="button" className="btn ghost small-btn" onClick={copyPassword}>
                  {copied ? "Copied" : "Copy password"}
                </button>
                <button
                  type="button"
                  className="btn ghost small-btn"
                  onClick={() => {
                    setReveal(null);
                    setCopied(false);
                  }}
                >
                  Done
                </button>
              </div>
              <p className="muted small">Shown once. Save it now — it can't be read back later.</p>
            </div>
          )}

          <form className="add-form" onSubmit={create}>
            <h2>Add a café</h2>
            <div className="add-grid">
              <label className="field">
                <span>Name</span>
                <input
                  required
                  maxLength={60}
                  value={form.name}
                  onChange={(event) => update("name", event.target.value)}
                  placeholder="Corner Cup Café"
                />
              </label>
              <label className="field">
                <span>Web address</span>
                <input
                  maxLength={40}
                  value={form.slug}
                  onChange={(event) => update("slug", event.target.value)}
                  placeholder="corner-cup"
                />
              </label>
              <label className="field">
                <span>Owner password</span>
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={100}
                  value={form.password}
                  onChange={(event) => update("password", event.target.value)}
                  placeholder="At least 12 characters"
                />
              </label>
            </div>

            <div className="add-grid">
              <label className="field">
                <span>Service style</span>
                <select
                  value={form.serviceMode}
                  onChange={(event) => update("serviceMode", event.target.value)}
                >
                  <option value="tables">Table service — guests scan a table QR</option>
                  <option value="counter">Counter — pickup numbers, no tables</option>
                </select>
              </label>
              <label className="field">
                <span>Tables to start with</span>
                <input
                  type="number"
                  min="0"
                  max="40"
                  value={form.tables}
                  onChange={(event) => update("tables", event.target.value)}
                  disabled={form.serviceMode === "counter"}
                />
              </label>
            </div>

            <MotionButton type="submit" className="btn primary" arrow={false} status={saving ? "busy" : "idle"}>
              {saving ? "Creating…" : "Create café"}
            </MotionButton>
            <p className="muted small">
              New cafés start without menu items or tables. Add the café's real menu and, for table
              service, its actual table count before inviting guests.
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}
