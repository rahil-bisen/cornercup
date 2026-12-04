// The owner's board reacts on the tap, not on the server's reply: Today's menu rows flip at once (and
// come back with a red mark if the save fails), Out of stock greys every matching line at once, and a
// status change slides the card out and into its next column before the PATCH has answered.
//
// Admin.jsx is JSX, so it is bundled once with esbuild into a throwaway module, deleted afterwards.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-admin-optimistic");
const bundlePath = path.join(workDir, "admin.bundle.mjs");

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><head><title>start</title></head><body></body></html>", {
  url: "http://localhost/c/warmup/owner",
  pretendToBeVisual: true,
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.MouseEvent = window.MouseEvent;
globalThis.PopStateEvent = window.PopStateEvent;
globalThis.localStorage = window.localStorage;
globalThis.sessionStorage = window.sessionStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
try {
  Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });
} catch {
  /* Node's own navigator is fine for rendering */
}

const { build } = await import("esbuild");
await mkdir(workDir, { recursive: true });
await build({
  entryPoints: [path.join(root, "src/pages/Admin.jsx")],
  outfile: bundlePath,
  bundle: true,
  format: "esm",
  platform: "browser",
  jsx: "automatic",
  external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react-router-dom"],
  logLevel: "silent",
});

const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { act } = await import("react-dom/test-utils");
const { BrowserRouter, Routes, Route } = await import("react-router-dom");
const { default: Admin } = await import(pathToFileURL(bundlePath).href);

test.after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const json = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

// `patch` answers every PATCH; it may return a promise the test resolves later.
// `post` answers POSTs and `get` may answer any GET first (return nothing to fall through).
async function mount({ orders = [], menu = [], patch, mode = "tables", post, get, calls = [] }) {
  globalThis.fetch = async (url, options = {}) => {
    const rest = (String(url).match(/\/api\/cafes\/[^/]+\/(.*)$/) || [])[1] || "";
    calls.push(`${options.method || "GET"} ${rest}`);
    if (options.method === "PATCH") return patch(rest, JSON.parse(options.body));
    if (options.method === "POST" && post) return post(rest, JSON.parse(options.body || "{}"));
    const custom = get && get(rest);
    if (custom) return custom;
    if (rest === "config") return json({ currency: "INR", slug: "c", cafe: { name: "Cafe" }, service: { mode }, payments: { provider: "none", gateway: null } });
    if (rest === "admin/session") return json({ ok: true, expiresIn: 3600, csrfToken: "csrf" });
    if (rest === "admin/orders") return json({ orders: typeof orders === "function" ? orders() : orders, statistics: null });
    if (rest === "admin/menu") return json({ items: typeof menu === "function" ? menu() : menu });
    return json({});
  };
  // The board caches each café's config by slug, so a counter café gets its own.
  window.history.replaceState({}, "", mode === "counter" ? "/c/counter-cafe/owner" : "/c/c/owner");
  window.localStorage.clear();
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const reactRoot = createRoot(container);
  const flush = async (ms = 0) => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  };
  await act(async () => {
    reactRoot.render(
      React.createElement(BrowserRouter, null, React.createElement(Routes, null, React.createElement(Route, { path: "/c/:slug/owner", element: React.createElement(Admin) })))
    );
  });
  await flush();
  return {
    container,
    flush,
    click: async (el) => {
      await act(async () => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true })));
    },
    tab: (name) => [...container.querySelectorAll("button")].find((b) => b.textContent === name),
    async unmount() {
      await act(async () => reactRoot.unmount());
      container.remove();
    },
  };
}

const order = (id, extra = {}) => ({
  id,
  tableLabel: "Table 3",
  queueNo: null,
  status: "new",
  paymentStatus: "unpaid",
  paymentMethod: "counter",
  totalCents: 29000,
  createdAt: new Date().toISOString(),
  note: "",
  items: [{ menuItemId: 7, outOfStock: false, name: "Paneer Roll", qty: 1 }],
  ...extra,
});

test("Today's menu flips on the tap, before the save answers", async () => {
  const held = deferred();
  const page = await mount({ menu: [{ id: 1, name: "Masala Chai", emoji: "☕", available: true, offToday: false }], patch: () => held.promise });
  try {
    await page.click(page.tab("Today's menu"));
    await page.flush();
    const row = () => page.container.querySelector(".today-row");
    await page.click(row());
    assert.match(row().textContent, /Out today/, "flipped straight away");
    assert.ok(row().classList.contains("off"));
    held.resolve(json({ ok: true, item: { id: 1, available: false, offToday: true } }));
    await page.flush();
    assert.match(row().textContent, /Out today/, "and stays flipped once saved");
  } finally {
    await page.unmount();
  }
});

test("a failed Today's menu save puts the row back as the server has it and marks it", async () => {
  const page = await mount({
    menu: [{ id: 1, name: "Masala Chai", emoji: "☕", available: true, offToday: false }],
    patch: () => json({ error: "Network down" }, 500),
  });
  try {
    await page.click(page.tab("Today's menu"));
    await page.flush();
    await page.click(page.container.querySelector(".today-row"));
    await page.flush();
    await page.flush();
    const row = page.container.querySelector(".today-row");
    assert.match(row.textContent, /Have it/, "back to the saved state");
    assert.ok(row.classList.contains("failed"), "marked for a moment");
    assert.match(page.container.querySelector('[role="alert"]').textContent, /Masala Chai wasn't saved/);
  } finally {
    await page.unmount();
  }
});

test("Out of stock asks first, greys every matching line at once, flashes a tick and offers Undo", async () => {
  const held = deferred();
  const orders = [order("A1"), order("A2")];
  const sent = [];
  const asked = [];
  let answer = false;
  window.confirm = (message) => (asked.push(message), answer);
  const page = await mount({ orders, patch: (rest, body) => (sent.push([rest, body]), sent.length === 1 ? held.promise : json({ ok: true })) });
  try {
    await page.click(page.container.querySelector(".stock-btn"));
    assert.equal(asked[0], "Mark Paneer Roll out of stock for everyone until midnight?");
    assert.equal(sent.length, 0, "a No changes nothing");
    assert.equal(page.container.querySelectorAll("li.is-out").length, 0);
    answer = true;
    await page.click(page.container.querySelector(".stock-btn"));
    const out = page.container.querySelectorAll("li.is-out");
    assert.equal(out.length, 2, "both orders' Paneer Roll lines, before the reply");
    const tags = [...page.container.querySelectorAll(".stock-tag")];
    assert.equal(tags.length, 2);
    assert.ok(tags.every((t) => t.classList.contains("just") && t.textContent.includes("✓")));
    held.resolve(json({ ok: true }));
    await page.flush();
    const undo = [...page.container.querySelectorAll(".undo-notice button")].find((b) => b.textContent === "Undo");
    assert.ok(undo, "an Undo after it saved");
    await page.click(undo);
    await page.flush();
    assert.deepEqual(sent[1], ["admin/menu/7", { available: true }]);
    assert.equal(page.container.querySelector(".undo-notice"), null);
  } finally {
    await page.unmount();
  }
});

test("a status change slides the card out and into its next column before the PATCH answers", async () => {
  const held = deferred();
  let status = "new";
  const page = await mount({ orders: () => [order("B1", { status })], patch: () => held.promise });
  try {
    const card = () => page.container.querySelector(".order-card");
    const action = [...card().querySelectorAll("button")].find((b) => b.textContent === "Preparing");
    await page.click(action);
    assert.ok(card().classList.contains("is-leaving"), "fading out at once");
    await page.flush(220);
    const col = card().closest(".board-col");
    assert.ok(col.classList.contains("preparing"), "already in Preparing while the PATCH is still open");
    assert.ok(card().classList.contains("is-moved"));
    status = "preparing";
    held.resolve(json({ ok: true }));
    await page.flush();
  } finally {
    await page.unmount();
  }
});

// The flicker: a poll that left before the server saved the move answers after it, with the old status.
test("a poll that answers late with the old status never puts the card back in its old column", async () => {
  let status = "new";
  const late = [];
  const held = deferred();
  const sent = [];
  const page = await mount({
    orders: () => [order("F1", { status })],
    patch: (rest, body) => (sent.push(body), held.promise),
    // While `late` is armed, a board read is answered later, with the status the server had when it was asked.
    get: (rest) => {
      if (rest !== "admin/orders" || !late.armed) return null;
      late.armed = false;
      const snapshot = [order("F1", { status })];
      const reply = deferred();
      late.push(() => reply.resolve(json({ orders: snapshot, statistics: null })));
      return reply.promise;
    },
  });
  const seen = [];
  const card = () => page.container.querySelector(".order-card");
  const columnNow = () => card().closest(".board-col").classList.contains("new") ? "new" : card().closest(".board-col").classList.contains("preparing") ? "preparing" : "other";
  const observer = new window.MutationObserver(() => card() && seen.push(columnNow()));
  try {
    await page.click([...card().querySelectorAll("button")].find((b) => b.textContent === "Preparing"));
    late.armed = true;
    await showScreen(); // the 3 s poll fires during the fade, before the server has the change
    assert.equal(late.length, 1, "that poll is still out");
    await page.flush(220);
    assert.equal(columnNow(), "preparing");
    observer.observe(page.container, { subtree: true, childList: true, attributes: true });

    const again = [...card().querySelectorAll("button")].find((b) => b.textContent === "Ready");
    assert.ok(again.disabled, "no second PATCH while the first is open");
    status = "preparing";
    held.resolve(json({ ok: true }));
    await page.flush();
    late[0](); // the stale answer lands last
    await page.flush();

    assert.equal(columnNow(), "preparing");
    assert.ok(!seen.includes("new"), `never back in New (saw ${seen.join(", ")})`);
    assert.equal(sent.length, 1);
  } finally {
    observer.disconnect();
    await page.unmount();
  }
});

test("a move another tab already made is refused: the card lands where the server has it and the error shows", async () => {
  let status = "new";
  const page = await mount({
    orders: () => [order("T1", { status })],
    patch: () => json({ error: "Another staff member already moved this order." }, 409),
  });
  try {
    status = "ready"; // moved on the other tablet; this one still shows New
    await page.click([...page.container.querySelectorAll(".order-card button")].find((b) => b.textContent === "Preparing"));
    await page.flush(220);
    await page.flush();
    assert.ok(page.container.querySelector(".order-card").closest(".board-col").classList.contains("ready"));
    assert.match(page.container.querySelector(".alert").textContent, /already moved/);
  } finally {
    await page.unmount();
  }
});

test("a counter café's unpaid Ready ticket is paid and handed over in one PATCH; dine-in keeps Served", async () => {
  const sent = [];
  const held = deferred();
  const page = await mount({ mode: "counter", orders: [order("R1", { status: "ready" })], patch: (rest, body) => (sent.push(body), held.promise) });
  try {
    const button = [...page.container.querySelectorAll(".order-actions .btn.primary")][0];
    assert.equal(button.textContent, "Paid ₹290.00 & handed over");
    await page.click(button);
    assert.deepEqual(sent, [{ status: "served", expectedStatus: "ready", paymentStatus: "counter" }], "one request carries both");
    held.resolve(json({ ok: true }));
    await page.flush();
  } finally {
    await page.unmount();
  }
  const dineIn = await mount({ orders: [order("R2", { status: "ready" })], patch: () => json({ ok: true }) });
  try {
    assert.equal([...dineIn.container.querySelectorAll(".order-actions .btn.primary")][0].textContent, "Served");
  } finally {
    await dineIn.unmount();
  }
});

test("served but unpaid stays in sight, and Payment received clears it on the tap", async () => {
  const sent = [];
  const held = deferred();
  const page = await mount({
    mode: "counter",
    orders: [order("S1", { status: "served" })],
    patch: (rest, body) => (sent.push(body), held.promise),
  });
  try {
    const owing = () => page.container.querySelector(".owing-list");
    assert.match(owing().textContent, /Served · still owes ₹290\.00/);
    assert.match(page.container.querySelector(".done-block").textContent, /completed \(0\)/, "not hidden under completed");
    await page.click([...owing().querySelectorAll("button")].find((b) => b.textContent === "Payment received"));
    assert.equal(owing(), null, "gone before the server answered");
    assert.deepEqual(sent, [{ paymentStatus: "counter" }]);
    held.resolve(json({ ok: true }));
    await page.flush();
  } finally {
    await page.unmount();
  }
});

// React reads typed text through the native value setter and an input event.
async function typeInto(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
const button = (page, text) => [...page.container.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
const showScreen = async () => {
  Object.defineProperty(window.document, "visibilityState", { value: "visible", configurable: true });
  await act(async () => window.document.dispatchEvent(new window.Event("visibilitychange")));
};

test("the board keeps polling behind another tab and stays mounted", async () => {
  const calls = [];
  const page = await mount({ orders: [order("K1")], patch: () => json({ ok: true }), calls });
  try {
    await page.click(page.tab("Sales"));
    await page.flush();
    const board = page.container.querySelector(".board");
    assert.ok(board, "the board is still in the page");
    assert.ok(board.closest(".admin-body").hidden, "just hidden");
    const before = calls.filter((c) => c === "GET admin/orders").length;
    await showScreen();
    await page.flush();
    assert.ok(calls.filter((c) => c === "GET admin/orders").length > before, "still polling while Sales is open");
    await page.click(page.tab("Orders"));
    assert.equal(page.container.querySelector(".board"), board, "the same board, not a fresh mount");
  } finally {
    await page.unmount();
  }
});

test("a refused Payment received stays on screen through the next poll", async () => {
  const page = await mount({
    orders: [order("E1", { status: "served" })],
    patch: () => json({ error: "This order was already paid online, so it doesn't need paying at the counter." }, 409),
  });
  try {
    await page.click(button(page, "Payment received"));
    await page.flush();
    const alert = () => page.container.querySelector(".alert");
    assert.match(alert().textContent, /already paid online/);
    await showScreen();
    await page.flush();
    assert.ok(alert(), "a poll does not wipe it");
    assert.match(alert().textContent, /already paid online/);
  } finally {
    await page.unmount();
  }
});

test("a cancelled paid order shows the refund, and cancelling a paid order says so", async () => {
  const paid = { paymentStatus: "confirmed", paymentMethod: "upi", paidAt: new Date().toISOString(), queueNo: 12 };
  const asked = [];
  window.confirm = (message) => (asked.push(message), false);
  const page = await mount({ orders: [order("X1", { ...paid, status: "cancelled" }), order("X2", { ...paid, status: "preparing" })], patch: () => json({ ok: true }) });
  try {
    await page.click([...page.container.querySelectorAll(".link-btn")].find((b) => /Show completed/.test(b.textContent)));
    assert.match(page.container.querySelector(".done-list .refund-tag").textContent, /Refund ₹290\.00/);
    await page.click(button(page, "Cancel"));
    assert.equal(asked[0], "Cancel order #12? The guest will see it was cancelled by the café. This order is already paid, so you'll need to refund ₹290.00.");
  } finally {
    await page.unmount();
  }
});

test("turning on two-factor keeps the recovery codes on screen and offers to sign in again", async () => {
  const calls = [];
  let confirmed = false;
  const page = await mount({
    calls,
    patch: () => json({ ok: true }),
    // After confirm the server has ended this session: any read would answer 401 and sign out.
    get: (rest) =>
      rest === "admin/mfa"
        ? confirmed
          ? json({ error: "Signed out" }, 401)
          : json({ available: true, enabled: false, managed: false })
        : rest === "admin/sessions"
          ? json({ sessions: [] })
          : null,
    post: (rest) => {
      if (rest === "admin/mfa/enroll") return json({ secret: "SECRET", otpauth: "otpauth://totp/x" });
      if (rest === "admin/mfa/confirm") {
        confirmed = true;
        return json({ recoveryCodes: ["AAAA-1111", "BBBB-2222"] });
      }
      return json({});
    },
  });
  try {
    await page.click(page.tab("Security"));
    await page.flush();
    await typeInto(page.container.querySelector('input[type="password"]'), "owner-password");
    await page.click(button(page, "Set up two-factor"));
    await page.flush();
    await typeInto(page.container.querySelector('input[placeholder="123456"]'), "123456");
    await page.click(button(page, "Turn on two-factor"));
    await page.flush();
    assert.match(page.container.textContent, /AAAA-1111/, "the codes are still on screen");
    assert.ok(button(page, "Done, sign in again"));
    assert.equal(calls.filter((c) => c === "GET admin/mfa").length, 1, "no reload after the session ended");
  } finally {
    await page.unmount();
  }
});
