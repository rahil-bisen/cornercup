// Admin → Menu → Options: option groups ("Size", "Milk", "Add-ons"), which items use them, and quick
// sold-out switches for single options. Every call goes through the board's `call` (session + CSRF).
// The server re-checks every rule here; the form only saves round trips.
import { useCallback, useEffect, useState } from "react";
import { money } from "../lib/money.js";

const blankOption = () => ({ id: null, name: "", price: "0", isDefault: false, available: true });
const blankGroup = () => ({ id: null, name: "", type: "single", required: false, min: 0, max: 1, options: [blankOption()] });

function toForm(group) {
  return {
    ...group,
    options: group.options.map((o) => ({ ...o, price: String(o.priceDeltaCents / 100) })),
  };
}

function move(list, index, by) {
  const next = [...list];
  const to = index + by;
  if (to < 0 || to >= next.length) return next;
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

function summary(group) {
  const rule =
    group.type === "single"
      ? group.required
        ? "choose 1"
        : "optional, choose 1"
      : group.min > 0
        ? `choose ${group.min}–${group.max}`
        : `up to ${group.max}`;
  return `${rule} · ${group.options.length} options`;
}

function GroupEditor({ initial, onSave, onCancel, saving }) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const setOption = (index, patch) =>
    setForm((f) => ({
      ...f,
      options: f.options.map((o, i) => {
        if (i === index) return { ...o, ...patch };
        // A single-choice group has one default at most, so ticking one clears the others.
        if (patch.isDefault && f.type === "single") return { ...o, isDefault: false };
        return o;
      }),
    }));

  const submit = (event) => {
    event.preventDefault();
    const options = form.options.map((o) => ({
      id: o.id,
      name: o.name.trim(),
      priceDeltaCents: Math.round(Number(o.price || 0) * 100),
      isDefault: o.isDefault,
      available: o.available,
    }));
    if (!form.name.trim()) return setError("Give the group a name.");
    if (options.some((o) => !o.name)) return setError("Every option needs a name.");
    if (options.some((o) => !Number.isSafeInteger(o.priceDeltaCents))) return setError("Enter prices like 40 or 40.50.");
    const min = form.type === "single" ? (form.required ? 1 : 0) : Number(form.min);
    const max = form.type === "single" ? 1 : Number(form.max);
    if (max < min) return setError("Max must be at least min.");
    setError("");
    onSave({ name: form.name.trim(), type: form.type, required: form.type === "single" ? form.required : min > 0, min, max, options });
  };

  return (
    <form className="option-editor" onSubmit={submit} aria-label={form.id ? `Edit ${initial.name}` : "New option group"}>
      <div className="option-editor-head">
        <label className="field">
          <span>Group name</span>
          <input value={form.name} maxLength={40} placeholder="Size" onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <fieldset className="option-type">
          <legend>Guests choose</legend>
          <label>
            <input type="radio" name="type" checked={form.type === "single"} onChange={() => setForm({ ...form, type: "single", max: 1 })} /> One
          </label>
          <label>
            <input type="radio" name="type" checked={form.type === "multi"} onChange={() => setForm({ ...form, type: "multi" })} /> Several
          </label>
        </fieldset>
        {form.type === "single" ? (
          <label className="loyalty-check">
            <input type="checkbox" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} />
            <span>Required</span>
          </label>
        ) : (
          <div className="option-minmax">
            <label className="field">
              <span>Min</span>
              <input type="number" min={0} max={20} value={form.min} onChange={(e) => setForm({ ...form, min: e.target.value })} />
            </label>
            <label className="field">
              <span>Max</span>
              <input type="number" min={1} max={20} value={form.max} onChange={(e) => setForm({ ...form, max: e.target.value })} />
            </label>
          </div>
        )}
      </div>

      <ol className="option-rows">
        {form.options.map((option, index) => (
          <li key={option.id ?? `new-${index}`} className="option-row">
            <label className="field">
              <span className="sr-only">Option {index + 1} name</span>
              <input value={option.name} maxLength={40} placeholder="Large" onChange={(e) => setOption(index, { name: e.target.value })} />
            </label>
            <label className="field option-price">
              <span className="sr-only">Extra price for option {index + 1}, in rupees</span>
              <span aria-hidden="true">+₹</span>
              <input type="number" step="0.5" inputMode="decimal" value={option.price} onChange={(e) => setOption(index, { price: e.target.value })} />
            </label>
            <label className="loyalty-check">
              <input
                type={form.type === "single" ? "radio" : "checkbox"}
                name="default"
                checked={option.isDefault}
                onChange={(e) => setOption(index, { isDefault: e.target.checked })}
                onClick={() => form.type === "single" && option.isDefault && setOption(index, { isDefault: false })}
              />
              <span>Default</span>
            </label>
            <label className="loyalty-check">
              <input type="checkbox" checked={!option.available} onChange={(e) => setOption(index, { available: !e.target.checked })} />
              <span>Sold out</span>
            </label>
            <span className="option-row-tools">
              <button type="button" className="icon-btn" onClick={() => setForm({ ...form, options: move(form.options, index, -1) })} disabled={index === 0} aria-label={`Move ${option.name || "option"} up`}>
                ↑
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setForm({ ...form, options: move(form.options, index, 1) })}
                disabled={index === form.options.length - 1}
                aria-label={`Move ${option.name || "option"} down`}
              >
                ↓
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setForm({ ...form, options: form.options.filter((_, i) => i !== index) })}
                disabled={form.options.length === 1}
                aria-label={`Remove ${option.name || "option"}`}
              >
                ✕
              </button>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" className="link-btn" onClick={() => setForm({ ...form, options: [...form.options, blankOption()] })} disabled={form.options.length >= 30}>
        + Add an option
      </button>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="btn primary small-btn" disabled={saving}>
          {saving ? "Saving…" : "Save group"}
        </button>
        <button type="button" className="btn ghost small-btn" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ItemGroups({ item, groups, onSave, busy }) {
  const attached = item.groupIds.map((id) => groups.find((g) => g.id === id)).filter(Boolean);
  const free = groups.filter((g) => !item.groupIds.includes(g.id));
  return (
    <li className="item-groups">
      <strong>{item.name}</strong>
      <span className="item-group-chips">
        {attached.length === 0 && <span className="muted small">No options</span>}
        {attached.map((group, index) => (
          <span key={group.id} className="item-group-chip">
            {group.name}
            <button type="button" className="icon-btn" disabled={busy || index === 0} onClick={() => onSave(item, move(item.groupIds, index, -1))} aria-label={`Show ${group.name} earlier for ${item.name}`}>
              ←
            </button>
            <button type="button" className="icon-btn" disabled={busy} onClick={() => onSave(item, item.groupIds.filter((id) => id !== group.id))} aria-label={`Remove ${group.name} from ${item.name}`}>
              ✕
            </button>
          </span>
        ))}
        {free.length > 0 && (
          <select
            aria-label={`Add an option group to ${item.name}`}
            value=""
            disabled={busy}
            onChange={(e) => e.target.value && onSave(item, [...item.groupIds, Number(e.target.value)])}
          >
            <option value="">+ Add group</option>
            {free.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
      </span>
    </li>
  );
}

export default function OptionsPanel({ call }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null); // a group form, or null
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await call("/api/admin/options");
      setData({ groups: (next && next.groups) || [], items: (next && next.items) || [] });
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [call]);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (work, done) => {
    setBusy(true);
    setError("");
    try {
      const next = await work();
      if (next && next.groups) setData({ groups: next.groups, items: next.items || [] });
      if (done) setStatus(done);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveGroup = async (body) => {
    const id = editing.id;
    const ok = await run(
      () => call(id ? `/api/admin/options/groups/${id}` : "/api/admin/options/groups", { method: id ? "PUT" : "POST", body: JSON.stringify(body) }),
      `Saved ${body.name}.`
    );
    if (ok) setEditing(null);
  };
  const removeGroup = (group) => {
    if (!window.confirm(`Delete ${group.name}? Items using it lose these choices. Past orders keep theirs.`)) return;
    run(() => call(`/api/admin/options/groups/${group.id}`, { method: "DELETE" }), `Deleted ${group.name}.`);
  };
  const reorder = (index, by) =>
    run(() => call("/api/admin/options/order", { method: "POST", body: JSON.stringify({ groupIds: move(data.groups, index, by).map((g) => g.id) }) }), "Order saved.");
  const saveItem = (item, groupIds) =>
    run(() => call(`/api/admin/menu/${item.id}/groups`, { method: "PUT", body: JSON.stringify({ groupIds }) }), `Updated ${item.name}.`);
  const toggleOption = async (group, option) => {
    const ok = await run(
      () => call(`/api/admin/options/${option.id}`, { method: "PATCH", body: JSON.stringify({ available: !option.available }) }),
      `${option.name} is ${option.available ? "sold out" : "available"}.`
    );
    if (ok) await load();
  };

  if (!data) return error ? <p className="alert">{error}</p> : <p className="muted">Loading options…</p>;
  const used = data.groups.filter((g) => g.itemCount > 0);

  return (
    <div className="options-admin">
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}

      {used.length > 0 && (
        <div className="menu-admin-group">
          <h2>Sold out options</h2>
          <p className="muted small">Out of oat milk? Switch it off here and guests can still order the drink with another milk.</p>
          {used.map((group) => (
            <div key={group.id} className="option-soldout">
              <h3>{group.name}</h3>
              <ul>
                {group.options.map((option) => (
                  <li key={option.id}>
                    <button
                      type="button"
                      className={`switch${option.available ? " on" : ""}`}
                      onClick={() => toggleOption(group, option)}
                      disabled={busy}
                      aria-pressed={option.available}
                      aria-label={`${group.name}: ${option.name} available`}
                    >
                      <span />
                      <em>{option.available ? "Available" : "Sold out"}</em>
                    </button>
                    {option.name}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="menu-admin-group">
        <h2>Option groups</h2>
        <p className="muted small">Choices guests make when they add an item, like size or milk. One group can be used by many items.</p>
        <ul className="option-groups">
          {data.groups.map((group, index) => (
            <li key={group.id} className="option-group-row">
              {editing && editing.id === group.id ? (
                <GroupEditor initial={editing} onSave={saveGroup} onCancel={() => setEditing(null)} saving={busy} />
              ) : (
                <>
                  <div>
                    <strong>{group.name}</strong>
                    <p className="muted small">
                      {summary(group)} · used by {group.itemCount} {group.itemCount === 1 ? "item" : "items"}
                    </p>
                    <p className="small option-preview">
                      {group.options.map((o) => `${o.name}${o.priceDeltaCents ? ` +${money(o.priceDeltaCents)}` : ""}${o.isDefault ? " (default)" : ""}${o.available ? "" : " — sold out"}`).join(" · ")}
                    </p>
                  </div>
                  <span className="row-actions">
                    <button type="button" className="icon-btn" disabled={busy || index === 0} onClick={() => reorder(index, -1)} aria-label={`Move ${group.name} up`}>
                      ↑
                    </button>
                    <button type="button" className="icon-btn" disabled={busy || index === data.groups.length - 1} onClick={() => reorder(index, 1)} aria-label={`Move ${group.name} down`}>
                      ↓
                    </button>
                    <button type="button" className="btn ghost small-btn" disabled={busy || editing !== null} onClick={() => setEditing(toForm(group))}>
                      Edit
                    </button>
                    <button type="button" className="btn ghost small-btn" disabled={busy || editing !== null} onClick={() => removeGroup(group)}>
                      Delete
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
        {editing && editing.id === null ? (
          <GroupEditor initial={editing} onSave={saveGroup} onCancel={() => setEditing(null)} saving={busy} />
        ) : (
          <button type="button" className="btn small-btn" disabled={editing !== null} onClick={() => setEditing(blankGroup())}>
            + New option group
          </button>
        )}
      </div>

      {data.groups.length > 0 && (
        <div className="menu-admin-group">
          <h2>Options on each item</h2>
          <p className="muted small">The order here is the order guests see. Items with no options still add in one tap.</p>
          <ul className="item-groups-list">
            {data.items.map((item) => (
              <ItemGroups key={item.id} item={item} groups={data.groups} onSave={saveItem} busy={busy} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
