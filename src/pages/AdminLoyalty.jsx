// Admin → Loyalty and Admin → Win-back. Owner-only (every call goes through the board's `call`, which
// carries the session and the CSRF token). Phones arrive masked; the only full number is inside each
// win-back row's own wa.me link.
import { useCallback, useEffect, useState } from "react";
import { refreshSiteConfig } from "../lib/config.js";
import { MotionButton } from "../components/MotionButton.jsx";

const DEFAULT_TEXT = "We miss you! Show this message for ₹{amount} off your next order";

function shortDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function daysAgo(iso) {
  if (!iso) return "";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

function toForm(s) {
  return {
    enabled: s.enabled,
    stampsNeeded: s.stampsNeeded,
    categories: s.categories,
    perItem: s.perItem,
    rewardType: s.rewardType,
    rewardItemId: s.rewardItemId == null ? "" : String(s.rewardItemId),
    rewardAmountRupees: s.rewardAmountCents / 100,
    expiryMonths: s.expiryMonths,
    winbackEnabled: s.winbackEnabled,
    winbackDays: s.winbackDays,
    winbackText: s.winbackText,
    winbackAmountRupees: s.winbackAmountCents / 100,
    winbackCooldownDays: s.winbackCooldownDays,
  };
}

// One settings form for both pages: each shows its own half, and saves the whole row.
function useLoyalty(call) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await call("/api/admin/loyalty");
      setData(next);
      setForm(toForm(next.settings));
    } catch (err) {
      setError(err.message);
    }
  }, [call]);
  useEffect(() => {
    load();
  }, [load]);

  const update = (key, value) => {
    setSaved(false);
    setForm((current) => ({ ...current, [key]: value }));
  };
  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const next = await call("/api/admin/loyalty", {
        method: "PATCH",
        body: JSON.stringify({ ...form, rewardItemId: form.rewardItemId === "" ? null : Number(form.rewardItemId) }),
      });
      setData(next);
      setForm(toForm(next.settings));
      setSaved(true);
      refreshSiteConfig();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };
  return { data, form, error, setError, saving, saved, update, save, load };
}

function SaveRow({ error, saved, saving }) {
  return (
    <>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {saved && <p className="muted small">Saved. Guests see it straight away.</p>}
      <MotionButton type="submit" className="btn primary" arrow={false} status={saving ? "busy" : "idle"}>
        {saving ? "Saving…" : "Save"}
      </MotionButton>
    </>
  );
}

export function LoyaltyTab({ call }) {
  const { data, form, error, setError, saving, saved, update, save, load } = useLoyalty(call);
  if (!form) return error ? <p className="alert">{error}</p> : <p className="muted">Loading…</p>;

  const toggleCategory = (name, on) =>
    update("categories", on ? [...form.categories, name] : form.categories.filter((c) => c !== name));
  const forget = async (c) => {
    if (!window.confirm(`Delete ${c.phone}, their stamps and offer history? This can't be undone.`)) return;
    try {
      await call(`/api/admin/customers/${c.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err.message);
    }
  };
  const optOut = async (id) => {
    try {
      await call(`/api/admin/customers/${id}/opt-out`, { method: "POST", body: "{}" });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <section aria-labelledby="loyalty-title">
      <div className="board-head-row">
        <h1 id="loyalty-title">Loyalty</h1>
        <p className="muted small">A stamp card for every paid order. Numbers stay with your café only.</p>
      </div>

      <div className="loyalty-stats">
        <div>
          <strong>{data.stats.members}</strong>
          <span className="muted small">members</span>
        </div>
        <div>
          <strong>{data.stats.stampsThisMonth}</strong>
          <span className="muted small">stamps given this month</span>
        </div>
        <div>
          <strong>{data.stats.rewardsThisMonth}</strong>
          <span className="muted small">rewards redeemed this month</span>
        </div>
      </div>

      <form className="loyalty-form" onSubmit={save}>
        <label className="loyalty-toggle">
          <input type="checkbox" checked={form.enabled} onChange={(e) => update("enabled", e.target.checked)} />
          <span>
            <strong>Stamp card on</strong>
            <span className="muted small"> · guests collect stamps with their mobile number</span>
          </span>
        </label>
        <div className="row">
          <label className="field">
            <span>Stamps for a reward</span>
            <input type="number" min={2} max={50} value={form.stampsNeeded} onChange={(e) => update("stampsNeeded", e.target.value)} />
          </label>
          <label className="field">
            <span>Stamps expire after (months)</span>
            <input type="number" min={1} max={60} value={form.expiryMonths} onChange={(e) => update("expiryMonths", e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>A stamp for each</span>
          <select value={form.perItem ? "item" : "order"} onChange={(e) => update("perItem", e.target.value === "item")}>
            <option value="order">Paid order</option>
            <option value="item">Item in a paid order</option>
          </select>
        </label>
        <fieldset className="field">
          <legend>Categories that earn stamps (none ticked = all)</legend>
          <div className="loyalty-cats">
            {data.categories.map((name) => (
              <label key={name}>
                <input type="checkbox" checked={form.categories.includes(name)} onChange={(e) => toggleCategory(name, e.target.checked)} />
                {name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="row">
          <label className="field">
            <span>Full card gives</span>
            <select value={form.rewardType} onChange={(e) => update("rewardType", e.target.value)}>
              <option value="item">A free menu item</option>
              <option value="amount">₹ off the bill</option>
            </select>
          </label>
          {form.rewardType === "item" ? (
            <label className="field">
              <span>Free item</span>
              <select value={form.rewardItemId} onChange={(e) => update("rewardItemId", e.target.value)}>
                <option value="">Choose…</option>
                {data.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="field">
              <span>Amount off (₹)</span>
              <input type="number" min={1} max={1000} value={form.rewardAmountRupees} onChange={(e) => update("rewardAmountRupees", e.target.value)} />
            </label>
          )}
        </div>
        <SaveRow error={error} saved={saved} saving={saving} />
      </form>

      <h2>Customers</h2>
      {data.customers.length === 0 ? (
        <p className="muted">No members yet. Guests join with their first paid order.</p>
      ) : (
        <div className="loyalty-table-wrap">
          <table className="loyalty-table">
            <thead>
              <tr>
                <th>Phone</th>
                <th>Visits</th>
                <th>Stamps</th>
                <th>Last visit</th>
                <th>WhatsApp offers</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.customers.map((c) => (
                <tr key={c.id}>
                  <td className="wide strong">{c.phone}</td>
                  <td data-label="Visits">{c.visits}</td>
                  <td data-label="Stamps">{c.stamps}</td>
                  <td data-label="Last visit">{shortDate(c.lastVisit)}</td>
                  <td data-label="WhatsApp offers">
                    {c.optedIn ? (
                      <button type="button" className="link-btn" onClick={() => optOut(c.id)} title="They replied STOP, or asked not to be messaged">
                        Opted in · mark opted out
                      </button>
                    ) : (
                      <span className="muted small">No</span>
                    )}
                  </td>
                  <td className="wide">
                    <button type="button" className="link-btn" onClick={() => forget(c)} title="When a customer asks to be deleted">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function WinbackTab({ call }) {
  const loyalty = useLoyalty(call);
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const loadList = useCallback(async () => {
    try {
      setList(await call("/api/admin/winback"));
    } catch (err) {
      setError(err.message);
    }
  }, [call]);
  useEffect(() => {
    loadList();
  }, [loadList]);

  const { form, update } = loyalty;
  const save = async (event) => {
    await loyalty.save(event);
    loadList();
  };
  // The link opens WhatsApp in a new tab; the row is marked as messaged today at the same moment.
  const sent = (row) => {
    call(`/api/admin/winback/${row.codeId}/sent`, { method: "POST", body: "{}" })
      .then(loadList)
      .catch((err) => setError(err.message));
  };

  return (
    <section aria-labelledby="winback-title">
      <div className="board-head-row">
        <h1 id="winback-title">Win-back</h1>
        <p className="muted small">Regulars who stopped coming, and who said yes to WhatsApp offers.</p>
      </div>

      {list && (
        <div className="loyalty-stats">
          <div>
            <strong>{list.rows.length}</strong>
            <span className="muted small">to message today</span>
          </div>
          <div>
            <strong>{list.stats.sent}</strong>
            <span className="muted small">messaged (90 days)</span>
          </div>
          <div>
            <strong>{list.stats.rate}%</strong>
            <span className="muted small">came back ({list.stats.cameBack})</span>
          </div>
        </div>
      )}

      {form && (
        <form className="loyalty-form" onSubmit={save}>
          <label className="loyalty-toggle">
            <input type="checkbox" checked={form.winbackEnabled} onChange={(e) => update("winbackEnabled", e.target.checked)} />
            <span>
              <strong>Win-back on</strong>
              <span className="muted small"> · checkout asks guests for WhatsApp consent</span>
            </span>
          </label>
          <div className="row">
            <label className="field">
              <span>Inactive after (days)</span>
              <input type="number" min={7} max={365} value={form.winbackDays} onChange={(e) => update("winbackDays", e.target.value)} />
            </label>
            <label className="field">
              <span>Offer amount (₹)</span>
              <input type="number" min={1} max={1000} value={form.winbackAmountRupees} onChange={(e) => update("winbackAmountRupees", e.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>Offer text ({"{amount}"} becomes the amount)</span>
            <input value={form.winbackText} maxLength={300} placeholder={DEFAULT_TEXT} onChange={(e) => update("winbackText", e.target.value)} />
          </label>
          <label className="field">
            <span>Don&apos;t message the same person again for (days)</span>
            <input type="number" min={1} max={365} value={form.winbackCooldownDays} onChange={(e) => update("winbackCooldownDays", e.target.value)} />
          </label>
          <SaveRow error={loyalty.error} saved={loyalty.saved} saving={loyalty.saving} />
        </form>
      )}

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {list && !list.enabled && <p className="muted">Switch win-back on to see who to message.</p>}
      {list && list.enabled && list.rows.length === 0 && <p className="muted">Nobody to win back today. The list refreshes every morning.</p>}
      {list && list.rows.length > 0 && (
        <div className="loyalty-table-wrap">
          <table className="loyalty-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Last visit</th>
                <th>Visits</th>
                <th>Favourite</th>
                <th>Code</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.rows.map((row) => (
                <tr key={row.codeId}>
                  <td className="wide strong">{row.phone}</td>
                  <td data-label="Last visit">{daysAgo(row.lastVisit)}</td>
                  <td data-label="Visits">{row.visits}</td>
                  <td data-label="Favourite">{row.favourite || "—"}</td>
                  <td data-label="Code">{row.code}</td>
                  <td className="wide">
                    <a className="btn primary small-btn" href={row.waLink} target="_blank" rel="noopener noreferrer" onClick={() => sent(row)}>
                      Send on WhatsApp
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        Every message ends with &ldquo;Reply STOP to opt out&rdquo;. When someone replies STOP, mark them opted out on the Loyalty page.
      </p>
    </section>
  );
}
