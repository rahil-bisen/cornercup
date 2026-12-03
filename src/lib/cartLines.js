// The cart as lines: one line per item + chosen options, keyed like the server's order lines. A plain
// item's key is its id, so a cart saved before options existed ({ "12": 2 }) reads as the same lines.
// Prices here are for display only: the server prices every line again.

// The most of one line (an item with its options) a guest can order. The server clamps to the same
// number (worker/orders.js MAX_LINE_QTY); tests/cart.limit.test.mjs keeps the two equal.
export const MAX_QTY = 20;

// The one rule for "may one more go in?": the item is on sale and the line is below its limit.
// shortcut: items have no per-item limit or stock count yet; when they do, return it from lineLimit.
export function lineLimit() {
  return MAX_QTY;
}

export function canAdd(item, currentQty) {
  return Boolean(item && item.available) && (Number(currentQty) || 0) < lineLimit(item);
}

// Adds only when allowed, and runs `onAdded` (the fly-to-cart animation) only when it really added.
export function addIfAllowed(item, currentQty, add, onAdded) {
  if (!canAdd(item, currentQty)) return false;
  add();
  if (onAdded) onAdded();
  return true;
}

// Same rule as worker/orders.js lineKey.
export function lineKey(itemId, optionIds = []) {
  const ids = [...new Set((optionIds || []).map(Number))].sort((a, b) => a - b);
  return ids.length ? `${Number(itemId)}:${ids.join(".")}` : String(Number(itemId));
}

// Whatever was in localStorage → { [key]: { itemId, optionIds, qty } }. Never throws. An old entry
// ({ "12": 2 }) has optionIds null: "not chosen yet", filled with the item's defaults once the menu
// is known (resolveLines).
export function migrateCart(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "number") {
      const itemId = Number(key);
      const qty = Math.min(MAX_QTY, Math.floor(value));
      if (Number.isInteger(itemId) && itemId > 0 && qty > 0) out[String(itemId)] = { itemId, optionIds: null, qty };
      continue;
    }
    if (!value || typeof value !== "object") continue;
    const itemId = Number(value.itemId);
    const qty = Math.min(MAX_QTY, Math.floor(Number(value.qty)));
    if (!Number.isInteger(itemId) || itemId < 1 || !(qty > 0)) continue;
    const optionIds = Array.isArray(value.optionIds) ? value.optionIds.map(Number).filter((id) => Number.isInteger(id) && id > 0) : null;
    const k = optionIds ? lineKey(itemId, optionIds) : String(itemId);
    out[k] = { itemId, optionIds, qty: Math.min(MAX_QTY, qty + (out[k] ? out[k].qty : 0)) };
  }
  return out;
}

export function itemGroups(item, groupsById) {
  return (item.groupIds || []).map((id) => groupsById.get(id)).filter(Boolean);
}

export function defaultOptionIds(groups) {
  const ids = [];
  for (const group of groups) for (const option of group.options) if (option.isDefault && option.available) ids.push(option.id);
  return ids;
}

// Does this choice satisfy every group? Returns null, or the first unmet group and why.
export function choiceProblem(groups, optionIds) {
  const chosen = new Set(optionIds);
  for (const group of groups) {
    const picked = group.options.filter((o) => chosen.has(o.id));
    if (picked.some((o) => !o.available)) return { group, reason: "soldout", option: picked.find((o) => !o.available) };
    if (picked.length < group.min) return { group, reason: "missing" };
    if (picked.length > group.max) return { group, reason: "toomany" };
  }
  const known = new Set(groups.flatMap((g) => g.options.map((o) => o.id)));
  if ([...chosen].some((id) => !known.has(id))) return { group: null, reason: "gone" };
  return null;
}

export function unitPrice(item, groups, optionIds) {
  const chosen = new Set(optionIds);
  let cents = item.priceCents;
  for (const group of groups) for (const option of group.options) if (chosen.has(option.id)) cents += option.priceDeltaCents;
  return cents;
}

// The chosen options in the item's group order, as { group, name, priceDeltaCents, key }. `key` is
// false for a group's default (Regular, Dairy): summaries leave those out.
export function chosenOptions(groups, optionIds) {
  const chosen = new Set(optionIds);
  const out = [];
  for (const group of groups) for (const option of group.options) if (chosen.has(option.id)) out.push({ group: group.name, name: option.name, priceDeltaCents: option.priceDeltaCents, key: !option.isDefault });
  return out;
}

// The cart joined with the menu: [{ key, item, optionIds, groups, options, unitCents, qty, problem }].
// Items no longer on the menu, or sold out, drop out (as they always did).
export function resolveLines(cart, itemsById, groupsById) {
  const lines = [];
  for (const [key, entry] of Object.entries(cart)) {
    const item = itemsById.get(entry.itemId);
    if (!item || !item.available || !(entry.qty > 0)) continue;
    const groups = itemGroups(item, groupsById);
    const optionIds = entry.optionIds === null ? defaultOptionIds(groups) : entry.optionIds;
    lines.push({
      key,
      item,
      optionIds,
      groups,
      options: chosenOptions(groups, optionIds),
      unitCents: unitPrice(item, groups, optionIds),
      qty: entry.qty,
      problem: groups.length || optionIds.length ? choiceProblem(groups, optionIds) : null,
    });
  }
  return lines;
}

// Adds qty of a line; the same item and options merge into one line.
export function addToCart(cart, itemId, optionIds, qty) {
  const key = lineKey(itemId, optionIds);
  const prev = cart[key] ? cart[key].qty : 0;
  return { ...cart, [key]: { itemId, optionIds: [...optionIds].sort((a, b) => a - b), qty: Math.min(MAX_QTY, prev + qty) } };
}

export function setLineQty(cart, key, qty) {
  const next = { ...cart };
  if (qty <= 0) delete next[key];
  else if (next[key]) next[key] = { ...next[key], qty: Math.min(MAX_QTY, qty) };
  return next;
}

// An edited line: the old one goes, and the new choice merges into any line that now matches it.
export function replaceLine(cart, oldKey, itemId, optionIds, qty) {
  const without = { ...cart };
  delete without[oldKey];
  return addToCart(without, itemId, optionIds, qty);
}

export function problemText(problem) {
  if (!problem) return "";
  if (problem.reason === "soldout") return `${problem.option.name} is sold out`;
  if (problem.reason === "missing") return `Choose a ${problem.group.name.toLowerCase()}`;
  if (problem.reason === "toomany") return `Too many ${problem.group.name.toLowerCase()}`;
  return "Some choices changed";
}

// "Large · Oat · Extra shot": the choices that differ from the defaults.
export function optionsSummary(options) {
  return (options || []).filter((o) => o.key !== false).map((o) => o.name).join(" · ");
}
