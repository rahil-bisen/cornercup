// Item customisation: option groups ("Size", "Milk", "Add-ons") and their options, per café. Groups are
// reusable: item_option_groups attaches a group to many items, in an order.
//
// The server is the only source of a price. A checkout line is an item id, the chosen option ids and a
// quantity; priceLine() checks every option against that item's groups (belongs, available, required
// filled, min/max) and works the unit price out from the database. Each order line stores a snapshot of
// what was chosen (group, option, price then), so later menu edits never change an old order.

import { lineKey } from "./orders.js";

export { lineKey };

/* ------------------------------------------------------------------ pure */

const NAME_MAX = 40;

// The owner's group form → { group, options } ready to store, or { error }.
export function validateGroupForm(body) {
  const b = body || {};
  const name = String(b.name || "").replace(/\s+/g, " ").trim();
  if (!name || name.length > NAME_MAX) return { error: "Give the group a name (up to 40 characters)." };
  const type = b.type === "multi" ? "multi" : "single";
  let required = Boolean(b.required);
  let min;
  let max;
  if (type === "single") {
    min = required ? 1 : 0;
    max = 1;
  } else {
    min = Number(b.min ?? (required ? 1 : 0));
    max = Number(b.max ?? 1);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 1 || min > 20 || max > 20) {
      return { error: "Min and max must be whole numbers (max 1–20)." };
    }
    if (required && min < 1) min = 1;
    if (max < min) return { error: "Max must be at least min." };
    required = min >= 1;
  }

  const rawOptions = Array.isArray(b.options) ? b.options : [];
  if (rawOptions.length === 0) return { error: "Add at least one option." };
  if (rawOptions.length > 30) return { error: "A group can have at most 30 options." };
  const options = [];
  for (const raw of rawOptions) {
    const optionName = String((raw && raw.name) || "").replace(/\s+/g, " ").trim();
    if (!optionName || optionName.length > NAME_MAX) return { error: "Every option needs a name (up to 40 characters)." };
    const delta = Number(raw.priceDeltaCents ?? 0);
    if (!Number.isInteger(delta) || Math.abs(delta) > 100000) return { error: `The price for ${optionName} isn't valid.` };
    const id = raw.id == null ? null : Number(raw.id);
    if (id !== null && (!Number.isInteger(id) || id < 1)) return { error: "One of those options isn't valid." };
    options.push({ id, name: optionName, priceDeltaCents: delta, isDefault: Boolean(raw.isDefault), available: raw.available !== false });
  }
  if (max > options.length) max = options.length;
  if (max < min) return { error: "Min can't be more than the number of options." };
  const defaults = options.filter((o) => o.isDefault).length;
  if (type === "single" && defaults > 1) return { error: "A single-choice group can have one default at most." };
  if (type === "multi" && defaults > max) return { error: `At most ${max} defaults for this group.` };
  return { group: { name, type, required, min, max }, options };
}

// The lowest unit price an item can reach with these groups. Used to refuse a menu that would let a
// guest build a negative price. groups: [{ type, min, max, options: [{ priceDeltaCents }] }]
export function cheapestUnitCents(baseCents, groups) {
  let total = Number(baseCents);
  for (const group of groups) {
    const deltas = group.options.map((o) => Number(o.priceDeltaCents)).sort((a, b) => a - b);
    let taken = 0;
    for (const delta of deltas) {
      if (taken >= group.max) break;
      if (taken < group.min || delta < 0) {
        total += delta;
        taken += 1;
      } else break;
    }
  }
  return total;
}

// One checkout line, priced. item: { id, name, price_cents }. groups: the item's attached groups in
// order, each { id, name, type, min, max, options: [{ id, name, priceDeltaCents, available }] }.
// Returns { unitCents, snapshot } or { error } (a message for the guest).
export function priceLine(item, groups, chosenIds) {
  const chosen = [...new Set((chosenIds || []).map(Number))];
  const byOption = new Map();
  for (const group of groups) for (const option of group.options) byOption.set(option.id, { group, option });
  for (const id of chosen) {
    const hit = byOption.get(id);
    if (!hit) return { error: `One of the choices for ${item.name} isn't on the menu any more.` };
    if (!hit.option.available) return { error: `${hit.option.name} is sold out — please choose something else for ${item.name}.` };
  }
  let unitCents = Number(item.price_cents);
  const snapshot = [];
  for (const group of groups) {
    const picked = group.options.filter((o) => chosen.includes(o.id));
    if (picked.length < group.min) {
      return { error: group.type === "single" ? `Choose a ${group.name.toLowerCase()} for ${item.name}.` : `Choose at least ${group.min} ${group.name.toLowerCase()} for ${item.name}.` };
    }
    if (picked.length > group.max) return { error: `Choose at most ${group.max} ${group.name.toLowerCase()} for ${item.name}.` };
    for (const option of picked) {
      unitCents += option.priceDeltaCents;
      snapshot.push({
        groupId: group.id,
        group: group.name,
        optionId: option.id,
        name: option.name,
        priceDeltaCents: option.priceDeltaCents,
        // A default (Regular, Dairy) needs no shout on the kitchen ticket; anything else does.
        isDefault: Boolean(option.isDefault),
      });
    }
  }
  if (unitCents < 0) return { error: `${item.name} can't be priced with those choices.` };
  return { unitCents, snapshot };
}

// "Large · Oat · Extra shot"
export function optionsLabel(snapshot) {
  return (snapshot || []).map((o) => o.name).join(" · ");
}

export function parseSnapshot(text) {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/* -------------------------------------------------------------- database */

function groupFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type === "multi" ? "multi" : "single",
    required: Boolean(row.required),
    min: Number(row.min_select) || 0,
    max: Number(row.max_select) || 1,
    sort: Number(row.sort) || 0,
    options: [],
  };
}

// Every group of a café with its options, and which groups each item has, in order.
export async function loadOptions(env, cafeId) {
  // Plain reads, not a batch: checkout's only batch stays the order insert (its retry logic and the
  // harness fault injection both key on that).
  const [groupRows, optionRows, links] = await Promise.all([
    env.DB.prepare("SELECT * FROM option_groups WHERE cafe_id = ? ORDER BY sort ASC, id ASC").bind(cafeId).all(),
    env.DB.prepare("SELECT * FROM options WHERE cafe_id = ? ORDER BY sort ASC, id ASC").bind(cafeId).all(),
    env.DB.prepare("SELECT item_id, group_id FROM item_option_groups WHERE cafe_id = ? ORDER BY sort ASC, group_id ASC").bind(cafeId).all(),
  ]);
  const groups = new Map();
  for (const row of groupRows.results || []) groups.set(row.id, groupFromRow(row));
  for (const row of optionRows.results || []) {
    const group = groups.get(row.group_id);
    if (!group) continue;
    group.options.push({
      id: row.id,
      name: row.name,
      priceDeltaCents: Number(row.price_delta_cents) || 0,
      isDefault: Boolean(row.is_default),
      available: Boolean(row.available),
    });
  }
  const itemGroups = new Map();
  for (const link of links.results || []) {
    if (!groups.has(link.group_id)) continue;
    if (!itemGroups.has(link.item_id)) itemGroups.set(link.item_id, []);
    itemGroups.get(link.item_id).push(link.group_id);
  }
  return { groups, itemGroups };
}

export function groupsForItem(loaded, itemId) {
  return (loaded.itemGroups.get(itemId) || []).map((id) => loaded.groups.get(id)).filter(Boolean);
}

// The guest menu's part: only groups some item uses, and per item its group ids.
export function menuOptionsPayload(loaded) {
  const used = new Set();
  for (const ids of loaded.itemGroups.values()) ids.forEach((id) => used.add(id));
  return [...loaded.groups.values()]
    .filter((g) => used.has(g.id))
    .map(({ sort, ...group }) => group);
}

// Prices every checkout line. lines: [{ key, itemId, optionIds, qty, note }]; rows: Map itemId → menu
// row. Returns { priced } (each line with unitCents and snapshot) or { error } for the guest.
export async function priceCheckoutLines(env, cafeId, lines, rows) {
  const loaded = await loadOptions(env, cafeId);
  const priced = [];
  for (const line of lines) {
    const result = priceLine(rows.get(line.itemId), groupsForItem(loaded, line.itemId), line.optionIds);
    if (result.error) return { error: result.error };
    priced.push({ ...line, unitCents: result.unitCents, snapshot: result.snapshot });
  }
  return { priced };
}

// Items whose cheapest build would be below ₹0 if `loaded` were saved. Returns their names.
function negativeItems(loaded, items) {
  return items.filter((item) => cheapestUnitCents(item.price_cents, groupsForItem(loaded, item.id)) < 0).map((i) => i.name);
}

async function menuRows(env, cafeId) {
  const { results } = await env.DB.prepare("SELECT id, name, price_cents FROM menu_items WHERE cafe_id = ? ORDER BY sort ASC, name ASC")
    .bind(cafeId)
    .all();
  return results || [];
}

export async function adminOptions(env, cafeId) {
  const loaded = await loadOptions(env, cafeId);
  const items = await menuRows(env, cafeId);
  return {
    groups: [...loaded.groups.values()].map((g) => ({ ...g, itemCount: [...loaded.itemGroups.values()].filter((ids) => ids.includes(g.id)).length })),
    items: items.map((item) => ({ id: item.id, name: item.name, groupIds: loaded.itemGroups.get(item.id) || [] })),
  };
}

// Create (groupId null) or replace a group and its options. Options keep their ids when sent back, so
// carts and "your usual" holding them keep working; options left out are removed.
export async function saveGroup(env, cafeId, groupId, form) {
  const loaded = await loadOptions(env, cafeId);
  if (groupId !== null && !loaded.groups.has(groupId)) return { error: "not_found" };
  const existing = groupId === null ? [] : loaded.groups.get(groupId).options.map((o) => o.id);
  for (const option of form.options) {
    if (option.id !== null && !existing.includes(option.id)) return { error: "One of those options isn't in this group." };
  }
  if (groupId !== null) {
    loaded.groups.set(groupId, { ...loaded.groups.get(groupId), ...form.group, options: form.options });
    const bad = negativeItems(loaded, await menuRows(env, cafeId));
    if (bad.length) return { error: `That would let ${bad[0]} cost less than ₹0.` };
  }

  const g = form.group;
  let id = groupId;
  if (id === null) {
    const next = await env.DB.prepare("SELECT COALESCE(MAX(sort), 0) + 10 AS s FROM option_groups WHERE cafe_id = ?").bind(cafeId).first();
    const made = await env.DB.prepare(
      "INSERT INTO option_groups (cafe_id, name, type, required, min_select, max_select, sort) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id"
    )
      .bind(cafeId, g.name, g.type, g.required ? 1 : 0, g.min, g.max, Number(next && next.s) || 10)
      .first();
    id = made.id;
  }
  const keep = form.options.filter((o) => o.id !== null).map((o) => o.id);
  const writes = [
    env.DB.prepare("UPDATE option_groups SET name = ?, type = ?, required = ?, min_select = ?, max_select = ? WHERE id = ? AND cafe_id = ?").bind(
      g.name,
      g.type,
      g.required ? 1 : 0,
      g.min,
      g.max,
      id,
      cafeId
    ),
    ...existing
      .filter((optionId) => !keep.includes(optionId))
      .map((optionId) => env.DB.prepare("DELETE FROM options WHERE id = ? AND group_id = ? AND cafe_id = ?").bind(optionId, id, cafeId)),
    ...form.options.map((o, index) =>
      o.id === null
        ? env.DB.prepare(
            "INSERT INTO options (cafe_id, group_id, name, price_delta_cents, is_default, available, sort) VALUES (?, ?, ?, ?, ?, ?, ?)"
          ).bind(cafeId, id, o.name, o.priceDeltaCents, o.isDefault ? 1 : 0, o.available ? 1 : 0, (index + 1) * 10)
        : env.DB.prepare(
            "UPDATE options SET name = ?, price_delta_cents = ?, is_default = ?, available = ?, sort = ? WHERE id = ? AND group_id = ? AND cafe_id = ?"
          ).bind(o.name, o.priceDeltaCents, o.isDefault ? 1 : 0, o.available ? 1 : 0, (index + 1) * 10, o.id, id, cafeId)
    ),
  ];
  await env.DB.batch(writes);
  return { id };
}

export async function deleteGroup(env, cafeId, groupId) {
  const results = await env.DB.batch([
    env.DB.prepare("DELETE FROM item_option_groups WHERE group_id = ? AND cafe_id = ?").bind(groupId, cafeId),
    env.DB.prepare("DELETE FROM options WHERE group_id = ? AND cafe_id = ?").bind(groupId, cafeId),
    env.DB.prepare("DELETE FROM option_groups WHERE id = ? AND cafe_id = ?").bind(groupId, cafeId),
  ]);
  return Number(results[2].meta && results[2].meta.changes) === 1;
}

export async function reorderGroups(env, cafeId, groupIds) {
  await env.DB.batch(
    groupIds.map((id, index) => env.DB.prepare("UPDATE option_groups SET sort = ? WHERE id = ? AND cafe_id = ?").bind((index + 1) * 10, id, cafeId))
  );
}

// Sold out for one option (e.g. oat milk) without hiding the item.
export async function setOptionAvailable(env, cafeId, optionId, available) {
  const result = await env.DB.prepare("UPDATE options SET available = ? WHERE id = ? AND cafe_id = ?")
    .bind(available ? 1 : 0, optionId, cafeId)
    .run();
  return Number(result.meta && result.meta.changes) === 1;
}

// Which groups an item has, in order. Every group must be this café's.
export async function setItemGroups(env, cafeId, itemId, groupIds) {
  const item = await env.DB.prepare("SELECT id, name, price_cents FROM menu_items WHERE id = ? AND cafe_id = ?").bind(itemId, cafeId).first();
  if (!item) return { error: "not_found" };
  const ids = [...new Set(groupIds.map(Number))];
  const loaded = await loadOptions(env, cafeId);
  if (ids.some((id) => !loaded.groups.has(id))) return { error: "One of those groups isn't on your menu." };
  loaded.itemGroups.set(itemId, ids);
  if (negativeItems(loaded, [item]).length) return { error: `That would let ${item.name} cost less than ₹0.` };
  await env.DB.batch([
    env.DB.prepare("DELETE FROM item_option_groups WHERE item_id = ? AND cafe_id = ?").bind(itemId, cafeId),
    ...ids.map((groupId, index) =>
      env.DB.prepare("INSERT INTO item_option_groups (item_id, group_id, cafe_id, sort) VALUES (?, ?, ?, ?)").bind(itemId, groupId, cafeId, (index + 1) * 10)
    ),
  ]);
  return { ok: true };
}

// "Your usual": the member's most ordered item-and-options combination at this café (ties go to the
// most recent), from paid orders only. Ids and names only, never anything else about the orders.
export async function usualOrder(env, cafeId, customerId) {
  const row = await env.DB.prepare(
    "SELECT COALESCE(oi.line_key, CAST(oi.menu_item_id AS TEXT)) AS k, oi.menu_item_id AS item_id, COUNT(DISTINCT o.id) AS n, MAX(o.created_at) AS last " +
      "FROM order_customer oc JOIN orders o ON o.id = oc.order_id AND o.cafe_id = oc.cafe_id JOIN order_items oi ON oi.order_id = o.id " +
      "WHERE oc.cafe_id = ? AND oc.customer_id = ? AND o.status != 'cancelled' " +
      "AND (o.payment_status = 'confirmed' OR (o.payment_status = 'counter' AND o.paid_at IS NOT NULL)) " +
      "AND oi.menu_item_id IS NOT NULL AND oi.price_cents > 0 GROUP BY k ORDER BY n DESC, last DESC LIMIT 1"
  )
    .bind(cafeId, customerId)
    .first();
  if (!row) return null;
  const [, ids = ""] = String(row.k).split(":");
  return { itemId: Number(row.item_id), optionIds: ids ? ids.split(".").map(Number) : [] };
}
