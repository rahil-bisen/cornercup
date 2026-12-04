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
async function mount({ orders = [], menu = [], patch, mode = "tables" }) {
  globalThis.fetch = async (url, options = {}) => {
    const rest = (String(url).match(/\/api\/cafes\/[^/]+\/(.*)$/) || [])[1] || "";
    if (options.method === "PATCH") return patch(rest, JSON.parse(options.body));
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

test("Out of stock greys every matching line at once and flashes a tick", async () => {
  const held = deferred();
  const orders = [order("A1"), order("A2")];
  const page = await mount({ orders, patch: () => held.promise });
  try {
    await page.click(page.container.querySelector(".stock-btn"));
    const out = page.container.querySelectorAll("li.is-out");
    assert.equal(out.length, 2, "both orders' Paneer Roll lines, before the reply");
    const tags = [...page.container.querySelectorAll(".stock-tag")];
    assert.equal(tags.length, 2);
    assert.ok(tags.every((t) => t.classList.contains("just") && t.textContent.includes("✓")));
    held.resolve(json({ ok: true }));
    await page.flush();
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
