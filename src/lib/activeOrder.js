// The guest's open order at this café, remembered on this device so "Add something else" can add to it
// instead of starting a new one. One entry per café slug: { orderId, trackToken, tableId, queueNo,
// businessDate }. It is written when an order is placed or its page opens with a valid token, and
// cleared once the order is served, cancelled or from another day. Same device only.
const key = (slug) => `cq_active_order:${slug || "cafe"}`;

function store() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readActiveOrder(slug) {
  try {
    const entry = JSON.parse(store()?.getItem(key(slug)) || "null");
    return entry && typeof entry.orderId === "string" && typeof entry.trackToken === "string" ? entry : null;
  } catch {
    return null;
  }
}

export function writeActiveOrder(slug, order, trackToken, tableId) {
  if (!order || !trackToken) return;
  try {
    store()?.setItem(
      key(slug),
      JSON.stringify({
        orderId: order.id,
        trackToken,
        tableId: tableId ? String(tableId) : null,
        queueNo: order.queueNo == null ? null : order.queueNo,
        businessDate: order.businessDate || null,
      })
    );
  } catch {
    /* storage full or blocked: adding falls back to a new order */
  }
}

// Clears only the entry for this order, so a newer order in another tab is never forgotten.
export function clearActiveOrder(slug, orderId) {
  const entry = readActiveOrder(slug);
  if (entry && (!orderId || entry.orderId === orderId)) {
    try {
      store()?.removeItem(key(slug));
    } catch {
      /* nothing to clear */
    }
  }
}
