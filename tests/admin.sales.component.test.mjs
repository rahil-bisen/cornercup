// The owner's Sales tab: period switch, totals and cards, the chart's text values, top sellers, the CSV
// link, the empty state, and a temporary error with Retry that does not sign the owner out.
//
// Admin.jsx is JSX, so it is bundled once with esbuild into a throwaway module, deleted afterwards.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-admin-sales");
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

function json(body, status = 200) {
  return { ok: status < 400, status, text: async () => JSON.stringify(body) };
}

const config = {
  currency: "INR",
  slug: "sales-cafe",
  cafe: { name: "Sales Cafe" },
  service: { mode: "counter" },
  payments: { provider: "none", gateway: false, keyId: null },
};

function salesReport(period, date, extra = {}) {
  const keys = period === "day" ? 24 : period === "month" ? 31 : 12;
  return {
    period,
    date,
    from: date,
    to: date,
    salesCents: 45000,
    orders: 3,
    averageCents: 15000,
    onlineCents: 30000,
    counterCents: 15000,
    unpaidCents: 5000,
    unpaidOrders: 1,
    series: Array.from({ length: keys }, (_, i) => ({ key: period === "day" ? i : i + 1, salesCents: i === 10 ? 45000 : 0, orders: i === 10 ? 3 : 0 })),
    topItems: [
      { name: "Masala Chai", qty: 5, revenueCents: 25000 },
      { name: "Brownie", qty: 2, revenueCents: 20000 },
    ],
    ...extra,
  };
}

// `sales(url)` answers each /admin/sales request; every request URL is recorded.
async function mount(sales) {
  const calls = [];
  let signedOut = false;
  globalThis.fetch = async (url) => {
    const match = String(url).match(/\/api\/cafes\/[^/]+\/(.*)$/);
    const rest = match ? match[1] : "";
    calls.push(rest);
    if (rest === "config") return json(config);
    if (rest === "admin/session") return json({ ok: true, expiresIn: 3600, csrfToken: "csrf" });
    if (rest === "admin/logout") signedOut = true;
    if (rest.startsWith("admin/sales")) return sales(rest);
    if (rest === "admin/orders") return json({ orders: [], statistics: null });
    return json({});
  };
  window.history.replaceState({}, "", "/c/sales-cafe/owner");
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const reactRoot = createRoot(container);
  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  };
  await act(async () => {
    reactRoot.render(
      React.createElement(
        BrowserRouter,
        null,
        React.createElement(Routes, null, React.createElement(Route, { path: "/c/:slug/owner", element: React.createElement(Admin) }))
      )
    );
  });
  await flush();
  const button = (text) => [...container.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
  const click = async (el) => {
    await act(async () => {
      el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await flush();
    await flush();
  };
  await click(button("Sales"));
  return {
    container,
    calls,
    button,
    click,
    flush,
    signedOut: () => signedOut,
    text: () => container.textContent.replace(/\s+/g, " "),
    async unmount() {
      await act(async () => reactRoot.unmount());
      container.remove();
    },
  };
}

test("the Sales tab shows the total, the cards, the chart's text values, top sellers and the CSV link", async () => {
  const page = await mount((rest) => {
    const q = new URLSearchParams(rest.split("?")[1]);
    return json(salesReport(q.get("period"), q.get("date") || "2026-12-02"));
  });
  try {
    assert.ok(page.calls.includes("admin/sales?period=day"), "first load asks for today (the server picks the café's date)");
    const text = page.text();
    assert.match(text, /₹450\.00/, "the big total");
    for (const label of ["Orders", "Average bill", "Online", "At the counter", "Still unpaid"]) assert.match(text, new RegExp(label));
    assert.match(text, /₹50\.00/, "unpaid shown apart");
    assert.match(text, /10:00: ₹450\.00, 3 orders/, "each bar has a text value for screen readers");
    assert.match(text, /Masala Chai× 5₹250\.00/);
    const csv = [...page.container.querySelectorAll("a")].find((a) => a.textContent.trim() === "Download CSV");
    assert.equal(csv.getAttribute("href"), "/api/cafes/sales-cafe/admin/sales.csv?period=day&date=2026-12-02");
    assert.ok(csv.hasAttribute("download"));

    // Previous day, then the month view keeps the same month.
    await page.click(page.container.querySelector('[aria-label="Previous day"]'));
    assert.ok(page.calls.includes("admin/sales?period=day&date=2026-12-01"));
    await page.click(page.button("Month"));
    assert.ok(page.calls.includes("admin/sales?period=month&date=2026-12"));
    assert.equal(page.button("Month").getAttribute("aria-pressed"), "true");
    await page.click(page.container.querySelector('[aria-label="Next month"]'));
    assert.ok(page.calls.includes("admin/sales?period=month&date=2027-01"), "next month crosses the year");
    await page.click(page.button("Year"));
    assert.ok(page.calls.includes("admin/sales?period=year&date=2027"));
  } finally {
    await page.unmount();
  }
});

test("the busiest line sits above the chart and the trend sits by the total", async () => {
  const page = await mount((rest) => {
    const q = new URLSearchParams(rest.split("?")[1]);
    const period = q.get("period");
    const extra =
      period === "day"
        ? { busiest: { key: 17, salesCents: 84000, orders: 12 }, trendPct: 18 }
        : period === "month"
          ? { busiest: { key: 14, salesCents: 20000, orders: 1 }, trendPct: -5 }
          : { busiest: { key: 3, salesCents: 50000, orders: 2 }, trendPct: null };
    return json(salesReport(period, q.get("date") || "2026-12-02", extra));
  });
  try {
    assert.match(page.text(), /Busiest: 5–6 PM · ₹840\.00 · 12 orders/);
    assert.equal(page.container.querySelector(".sales-busiest").nextElementSibling.className.includes("sales-chart"), true);
    assert.match(page.container.querySelector(".sales-total").textContent, /\+18% vs previous day/);
    await page.click(page.button("Month"));
    assert.match(page.text(), /Busiest: 14 Dec · ₹200\.00 · 1 order(?!s)/);
    assert.match(page.text(), /-5% vs previous month/);
    await page.click(page.button("Year"));
    assert.match(page.text(), /Busiest: Mar · ₹500\.00 · 2 orders/);
    assert.match(page.text(), /no comparison/, "the year before sold nothing");
  } finally {
    await page.unmount();
  }
});

test("a period with no sales says so", async () => {
  const page = await mount(() => json(salesReport("day", "2026-12-02", { salesCents: 0, orders: 0, averageCents: 0, onlineCents: 0, counterCents: 0, topItems: [] })));
  try {
    assert.match(page.text(), /No sales in this period yet\./);
    assert.equal(page.container.querySelector(".sales-chart"), null);
  } finally {
    await page.unmount();
  }
});

test("a temporary error shows Retry and keeps the owner signed in", async () => {
  let fail = true;
  const page = await mount(() => (fail ? json({ error: "Something went wrong. Please try again." }, 500) : json(salesReport("day", "2026-12-02"))));
  try {
    assert.match(page.container.querySelector('[role="alert"]').textContent, /Something went wrong/);
    assert.equal(page.signedOut(), false, "not signed out");
    assert.ok(page.button("Sales"), "still on the dashboard");
    fail = false;
    await page.click(page.button("Retry"));
    assert.match(page.text(), /₹450\.00/);
  } finally {
    await page.unmount();
  }
});
