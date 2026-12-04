// The tracking heading used to be hardcoded to "Order confirmed", which is only true while the ticket
// is new: a served or cancelled order that still claims to be confirmed is simply wrong. This test pins
// the wording to the status the server actually reported, and pins the queue number to the element the
// layout treats as the headline.
//
// OrderStatus.jsx is JSX, so it is bundled once with esbuild into a throwaway module before importing.
// The bundle is deleted afterwards; nothing is added to the build output.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-status-heading");
const bundlePath = path.join(workDir, "orderstatus.bundle.mjs");

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/c/cafe-a/order/ABC123",
  pretendToBeVisual: true,
});
const { window } = dom;

globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Node = window.Node;
globalThis.Event = window.Event;
globalThis.PopStateEvent = window.PopStateEvent;
globalThis.localStorage = window.localStorage;
globalThis.sessionStorage = window.sessionStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { build } = await import("esbuild");
await mkdir(workDir, { recursive: true });
await build({
  entryPoints: [path.join(root, "src/pages/OrderStatus.jsx")],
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
const { default: OrderStatus } = await import(pathToFileURL(bundlePath).href);

test.after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const TOKEN = "Ye5lqWPc95rcOVDsXdrLsTV5ioQzOTR_g2Ga5Yt3aLc";

// A table order: no queue number, delivered to the table.
const TABLE_ORDER = {
  id: "ABC123",
  tableId: 1,
  tableLabel: "Table 1",
  queueNo: null,
  note: "",
  status: "new",
  totalCents: 5000,
  paymentMethod: "counter",
  paymentStatus: "counter",
  createdAt: "2026-01-01T00:00:00.000Z",
  items: [{ name: "Masala Chai", emoji: "", priceCents: 5000, qty: 1 }],
};

// A counter order: collected at the counter with a pickup number.
const PICKUP_ORDER = { ...TABLE_ORDER, tableId: null, tableLabel: "Pickup", queueNo: 12 };

async function mount(order) {
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ order }) });

  window.history.replaceState({}, "", `http://localhost/c/cafe-a/order/ABC123#t=${TOKEN}`);

  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const reactRoot = createRoot(container);

  const element = React.createElement(
    BrowserRouter,
    null,
    React.createElement(
      Routes,
      null,
      React.createElement(Route, { path: "/c/:slug/order/:orderId", element: React.createElement(OrderStatus) })
    )
  );

  await act(async () => {
    reactRoot.render(element);
  });
  await act(async () => {
    await Promise.resolve();
  });

  return {
    heading: () => container.querySelector("h1")?.textContent || "",
    queue: () => container.querySelector(".order-ticket-number")?.textContent || "",
    eyebrow: () => container.querySelector(".order-ticket .eyebrow")?.textContent || "",
    steps: () => [...container.querySelectorAll(".timeline-step")].map((el) => el.className),
    stepTitles: () => [...container.querySelectorAll(".timeline-step strong")].map((el) => el.textContent),
    current: () => container.querySelector('.timeline-step[aria-current="step"] strong')?.textContent || "",
    wait: () => container.querySelector(".wait-estimate")?.textContent || "",
    text: () => container.textContent.replace(/\s+/g, " "),
    unmount: async () => {
      await act(async () => {
        reactRoot.unmount();
      });
      container.remove();
    },
  };
}

test("an order placed before daily numbers keeps its code as the big number", async () => {
  const page = await mount(TABLE_ORDER);
  try {
    assert.equal(page.heading(), "Thanks — your order is in!");
    assert.equal(page.eyebrow(), "Your order number");
    assert.equal(page.queue(), "Order #ABC123", "no daily number: the old code, shown large");
    assert.match(page.text(), /Table 1/);
    assert.deepEqual(page.stepTitles(), ["Received", "Preparing", "Ready"], "no Served step for the guest");
    assert.equal(page.current(), "Received", "the current step is marked for assistive tech");
  } finally {
    await page.unmount();
  }
});

test("headings follow every intermediate status of a table order", async () => {
  const cases = [
    ["preparing", "Being prepared"],
    ["ready", "Your order is ready"],
    ["served", "Served"],
  ];
  for (const [status, expected] of cases) {
    const page = await mount({ ...TABLE_ORDER, status });
    try {
      assert.equal(page.heading(), expected, `status ${status} shows its own heading`);
      assert.deepEqual(page.stepTitles(), ["Received", "Preparing", "Ready"]);
      if (status !== "preparing") {
        // Staff still tap Served on the board; the guest's timeline just stays on its last step.
        assert.equal(page.current(), "Ready");
        assert.match(page.text(), /Coming to your table now — enjoy!/);
      }
    } finally {
      await page.unmount();
    }
  }
});

test("a pickup order is told to collect, and its queue number is the headline", async () => {
  const ready = await mount({ ...PICKUP_ORDER, status: "ready" });
  try {
    assert.equal(ready.heading(), "Ready — enjoy!");
    assert.deepEqual(ready.stepTitles(), ["Received", "Preparing", "Ready"], "pickup has no Collected step");
    assert.equal(ready.current(), "Ready");
    assert.equal(ready.eyebrow(), "Your order number");
    assert.equal(ready.queue(), "Order #12", "the daily number, not a table label");
  } finally {
    await ready.unmount();
  }

  // Staff may still tap Served on the board: the guest sees the same finished Ready step.
  const served = await mount({ ...PICKUP_ORDER, status: "served" });
  try {
    assert.equal(served.heading(), "Ready — enjoy!");
    assert.deepEqual(served.stepTitles(), ["Received", "Preparing", "Ready"]);
    assert.equal(served.current(), "Ready", "the last step, not back at Received");
    assert.doesNotMatch(served.text(), /Collected/);
  } finally {
    await served.unmount();
  }
});

test("a cancelled order says so and shows no progress timeline", async () => {
  const page = await mount({ ...PICKUP_ORDER, status: "cancelled" });
  try {
    assert.equal(page.heading(), "Order cancelled");
    assert.equal(page.steps().length, 0, "no step is claimed for a cancelled order");
  } finally {
    await page.unmount();
  }
});

test("the usual wait shows only while the order is on its way, and only when the café set one", async () => {
  const waiting = await mount({ ...TABLE_ORDER, typicalWaitMin: 15 });
  try {
    assert.match(waiting.wait(), /Usually ready in about 15 min \(around /);
  } finally {
    await waiting.unmount();
  }
  for (const order of [{ ...TABLE_ORDER, typicalWaitMin: 0 }, TABLE_ORDER, { ...TABLE_ORDER, typicalWaitMin: 15, status: "ready" }]) {
    const page = await mount(order);
    try {
      assert.equal(page.wait(), "", `no estimate for ${JSON.stringify({ wait: order.typicalWaitMin, status: order.status })}`);
    } finally {
      await page.unmount();
    }
  }
});

test("a dish's note is shown under it on the receipt", async () => {
  const page = await mount({
    ...TABLE_ORDER,
    items: [{ name: "Masala Chai", emoji: "", priceCents: 5000, qty: 2, note: "less sugar" }],
  });
  try {
    assert.match(page.text(), /2× Masala Chai“less sugar”/);
  } finally {
    await page.unmount();
  }
});

test("a dine-in order with a daily number shows it large and in the tab title", async () => {
  const page = await mount({ ...TABLE_ORDER, queueNo: 23, cafeName: "Chai Kona Café" });
  try {
    assert.equal(page.queue(), "Order #23");
    assert.equal(document.title, "Order #23 · Chai Kona Café");
    assert.doesNotMatch(page.queue(), /ABC123/, "the random code is not the headline");
  } finally {
    await page.unmount();
  }
});

/* ------------------------------------------------- polling stops when finished */

// Records the page's 15-second poll timer, and lets each fetch answer with the order as it is "now".
async function watchPolling(firstStatus) {
  const timers = new Map();
  const cleared = new Set();
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => {
    const id = realSet(() => {}, 1 << 30);
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    cleared.add(id);
    realClear(id);
  };
  const page = await mount({ ...TABLE_ORDER, status: firstStatus });
  let current = firstStatus;
  let reads = 0;
  globalThis.fetch = async () => {
    reads += 1;
    return { ok: true, status: 200, text: async () => JSON.stringify({ order: { ...TABLE_ORDER, status: current } }) };
  };
  const live = () => [...timers.keys()].filter((id) => timers.get(id).ms === 15000 && !cleared.has(id));
  return {
    page,
    live,
    reads: () => reads,
    setStatus(next) {
      current = next;
    },
    async tick() {
      for (const id of live()) await act(async () => timers.get(id).fn());
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    },
    async done() {
      await page.unmount();
      globalThis.setInterval = realSet;
      globalThis.clearInterval = realClear;
    },
  };
}

for (const status of ["served", "cancelled"]) {
  test(`a ${status} order is not polled, and stops saying it updates live`, async () => {
    const watch = await watchPolling(status);
    try {
      await watch.tick();
      assert.equal(watch.live().length, 0, "no poll timer left running");
      assert.equal(watch.reads(), 0, "no further requests");
      assert.doesNotMatch(watch.page.text(), /Updating live/);
    } finally {
      await watch.done();
    }
  });
}

test("an order still on its way keeps polling, and stops the moment it is served", async () => {
  const watch = await watchPolling("ready");
  try {
    assert.equal(watch.live().length, 1, "polling while it is on its way");
    assert.match(watch.page.text(), /Updating live/);

    watch.setStatus("served");
    await watch.tick();
    assert.equal(watch.live().length, 0, "the timer stopped once the order was served");
    const reads = watch.reads();
    await watch.tick();
    assert.equal(watch.reads(), reads, "and nothing more is fetched");
    assert.doesNotMatch(watch.page.text(), /Updating live/);
  } finally {
    await watch.done();
  }
});
