// Component regression tests for the guest tracking page: the real OrderStatus component is mounted with
// React and jsdom at a real URL, so what is asserted is the request the browser would actually make —
// including the header the token travels in — not a helper called beside it.
//
// Covered:
//   1. a URL with #t=<token> sends the token as `x-order-token` and never in the path or query;
//   2. a URL with no fragment renders the not-found card immediately and makes no request at all
//      (before this was fixed it spun on "Finding your order…" forever);
//   3. a 404 from the server shows the same card and no order details.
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
const workDir = path.join(here, ".tmp-status");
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
const ORDER = {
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

function reply(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

// Mounts the page at `href` and records every fetch with the options it was given.
async function mount(href, respond) {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), headers: options.headers || {}, method: options.method || "GET" });
    return respond(String(url));
  };

  window.history.replaceState({}, "", href);

  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const reactRoot = createRoot(container);

  const element = React.createElement(
    BrowserRouter,
    null,
    React.createElement(
      Routes,
      null,
      React.createElement(Route, { path: "/c/:slug/t/:tableId/order/:orderId", element: React.createElement(OrderStatus) }),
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
    calls,
    container,
    text: () => container.textContent.replace(/\s+/g, " ").trim(),
    unmount: async () => {
      await act(async () => {
        reactRoot.unmount();
      });
      container.remove();
    },
  };
}

test("the token is sent as a header, never in the path or query", async () => {
  const page = await mount(`http://localhost/c/cafe-a/t/1/order/ABC123#t=${TOKEN}`, () => reply({ order: ORDER }));
  try {
    assert.equal(page.calls.length >= 1, true, "the page asked for its order");
    const call = page.calls[0];
    assert.equal(call.url, "/api/cafes/cafe-a/orders/ABC123", "a scoped path with no token in it");
    assert.ok(!call.url.includes(TOKEN), "the token never appears in a URL");
    assert.equal(call.headers["x-order-token"], TOKEN, "the token travels in the header");
    assert.match(page.text(), /your order is in/);
    assert.match(page.text(), /ABC123/);
  } finally {
    await page.unmount();
  }
});

test("a link with no fragment shows the not-found card and sends no request", async () => {
  const page = await mount("http://localhost/c/cafe-a/t/1/order/ABC123", () => reply({ order: ORDER }));
  try {
    assert.equal(page.calls.length, 0, "no request is made without a token");
    assert.match(page.text(), /Order not found/, "it does not spin forever");
    assert.match(page.text(), /missing its tracking code/);
    assert.match(page.text(), /don't pay again/, "a guest back from Cashfree's return_url is told not to pay again");
    assert.ok(!/Pay ₹|by UPI/.test(page.text()), "and is never offered Pay");
    assert.ok(!page.text().includes("Masala Chai"), "no order detail is shown");
    assert.ok(!page.text().includes("₹50.00"));
  } finally {
    await page.unmount();
  }
});

test("a rejected token shows the same card without leaking the order", async () => {
  const page = await mount(`http://localhost/c/cafe-a/t/1/order/ABC123#t=${"x".repeat(43)}`, () =>
    reply({ error: "We couldn't find that order." }, 404)
  );
  try {
    assert.equal(page.calls.length >= 1, true, "it did ask, with the wrong token");
    assert.equal(page.calls[0].headers["x-order-token"], "x".repeat(43));
    assert.match(page.text(), /Order not found/);
    assert.match(page.text(), /We couldn't find that order/);
    assert.ok(!page.text().includes("Masala Chai"), "the order is not rendered");
  } finally {
    await page.unmount();
  }
});

// --- Stage 9A: a counter order never opens an online payment panel ---------------------------

async function settle() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const CONFIG = {
  currency: "INR",
  cafe: { name: "Corner Cup" },
  service: { mode: "counter" },
  payments: { provider: "razorpay", gateway: true, keyId: "rzp_test_key" },
};

test("an unpaid counter order shows no online payment panel and calls no payment endpoint", async () => {
  const order = { ...ORDER, paymentMethod: "counter", paymentStatus: "unpaid" };
  const page = await mount(`http://localhost/c/counter-cafe/t/1/order/ABC123#t=${TOKEN}`, () => reply({ order }));
  try {
    await settle();
    assert.match(page.text(), /Pay at the counter/);
    assert.doesNotMatch(page.text(), /Pay now/, "no Razorpay panel");
    assert.doesNotMatch(page.text(), /Pay ₹/);
    assert.equal(page.calls.some((c) => c.url.includes("/payment")), false, "no payment endpoint was called");
    assert.equal(page.calls.some((c) => c.url.includes("/config")), false, "the payment config was never fetched");
  } finally {
    await page.unmount();
  }
});

test("an unpaid razorpay order still offers the gateway, and charges nothing until asked", async () => {
  const order = { ...ORDER, paymentMethod: "razorpay", paymentStatus: "unpaid", tableId: null, queueNo: 7 };
  const page = await mount(`http://localhost/c/gateway-cafe/order/ABC123#t=${TOKEN}`, (url) =>
    url.includes("/config") ? reply(CONFIG) : reply({ order })
  );
  try {
    await settle();
    assert.match(page.text(), /Pay now/, "the gateway panel is shown");
    assert.match(page.text(), /Pay ₹50\.00/);
    assert.match(page.text(), /I'll pay at the counter instead/);
    assert.equal(
      page.calls.some((c) => c.url.includes("/payment/razorpay")),
      false,
      "opening the page never starts a payment"
    );
  } finally {
    await page.unmount();
  }
});

test("once staff take payment at the counter the guest sees it as paid", async () => {
  // Staff "Payment received" sets payment_status 'counter' AND paid_at; a guest who only chose to pay at
  // the counter gets 'counter' without paid_at and still owes the bill.
  const paid = { ...ORDER, paymentMethod: "counter", paymentStatus: "counter", paidAt: "2026-11-27T10:30:00.000Z" };
  const page = await mount(`http://localhost/c/counter-cafe/t/1/order/ABC123#t=${TOKEN}`, () => reply({ order: paid }));
  try {
    await settle();
    assert.match(page.text(), /Paid at the counter/);
    assert.match(page.text(), /Payment received/);
    assert.doesNotMatch(page.text(), /Pay at the counter/);
  } finally {
    await page.unmount();
  }

  const owed = { ...ORDER, paymentMethod: "counter", paymentStatus: "counter", paidAt: null };
  const second = await mount(`http://localhost/c/counter-cafe/t/1/order/ABC123#t=${TOKEN}`, () => reply({ order: owed }));
  try {
    await settle();
    assert.match(second.text(), /Pay at the counter/, "choosing the counter is not the same as having paid");
    assert.doesNotMatch(second.text(), /Payment received/);
  } finally {
    await second.unmount();
  }
});

test("an online order on Razorpay test keys says TEST MODE, even after it is paid", async () => {
  const testConfig = { ...CONFIG, payments: { ...CONFIG.payments, testMode: true } };
  const order = { ...ORDER, paymentMethod: "razorpay", paymentStatus: "confirmed", paidAt: "2026-11-27T10:30:00.000Z" };
  const page = await mount(`http://localhost/c/testmode-cafe/order/ABC123#t=${TOKEN}`, (url) =>
    url.includes("/config") ? reply(testConfig) : reply({ order })
  );
  try {
    await settle();
    assert.match(page.text(), /TEST MODE: no real money/);
  } finally {
    await page.unmount();
  }
});

test("live keys show no TEST MODE notice on tracking", async () => {
  const liveConfig = { ...CONFIG, payments: { ...CONFIG.payments, keyId: "rzp_live_key", testMode: false } };
  const order = { ...ORDER, paymentMethod: "razorpay", paymentStatus: "confirmed", paidAt: "2026-11-27T10:30:00.000Z" };
  const page = await mount(`http://localhost/c/live-cafe/order/ABC123#t=${TOKEN}`, (url) =>
    url.includes("/config") ? reply(liveConfig) : reply({ order })
  );
  try {
    await settle();
    assert.doesNotMatch(page.text(), /TEST MODE/);
  } finally {
    await page.unmount();
  }
});

test("once Razorpay returns a payment id, Pay and the counter option are gone for good", async () => {
  const order = { ...ORDER, paymentMethod: "razorpay", paymentStatus: "unpaid", tableId: null, queueNo: 7 };
  // A stand-in for Razorpay Checkout: opening it completes the payment and calls the page's handler.
  window.Razorpay = class {
    constructor(options) {
      this.options = options;
    }
    on() {}
    open() {
      setTimeout(() => this.options.handler({ razorpay_payment_id: "pay_1", razorpay_order_id: "order_1", razorpay_signature: "sig" }), 0);
    }
  };
  const page = await mount(`http://localhost/c/paying-cafe/order/ABC123#t=${TOKEN}`, (url) => {
    if (url.includes("/config")) return reply(CONFIG);
    if (url.includes("/payment/razorpay/verify")) return reply({ ok: true, paymentStatus: "unpaid" }); // still clearing
    if (url.includes("/payment/razorpay")) {
      return reply({ payment: { keyId: "rzp_test_key", razorpayOrderId: "order_1", amount: 5000, currency: "INR", name: "Corner Cup" } });
    }
    return reply({ order });
  });
  try {
    await settle();
    const pay = [...page.container.querySelectorAll("button")].find((b) => /^Pay ₹/.test(b.textContent.trim()));
    assert.ok(pay, "Pay is offered before paying");
    await act(async () => {
      pay.click();
    });
    await settle();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    await settle();
    assert.match(page.text(), /Payment received, confirming/);
    assert.doesNotMatch(page.text(), /Pay ₹/, "no second Pay button");
    assert.doesNotMatch(page.text(), /pay at the counter instead/i, "no counter option after paying");
    assert.ok(page.calls.some((c) => c.url.includes("/payment/razorpay/verify")), "the payment was reported to the server");
  } finally {
    delete window.Razorpay;
    await page.unmount();
  }
});

test("a confirmed or counter-paid order shows no Pay button", async () => {
  for (const [slug, paid] of [
    ["paid-online", { paymentMethod: "razorpay", paymentStatus: "confirmed", paidAt: "2026-11-27T10:30:00.000Z" }],
    ["paid-counter", { paymentMethod: "counter", paymentStatus: "counter", paidAt: "2026-11-27T10:30:00.000Z" }],
  ]) {
    const page = await mount(`http://localhost/c/${slug}/order/ABC123#t=${TOKEN}`, (url) =>
      url.includes("/config") ? reply(CONFIG) : reply({ order: { ...ORDER, ...paid } })
    );
    try {
      await settle();
      assert.doesNotMatch(page.text(), /Pay ₹/, slug);
      assert.doesNotMatch(page.text(), /pay at the counter instead/i, slug);
    } finally {
      await page.unmount();
    }
  }
});

test("an all-instant order paid online shows Served and asks the guest to collect it", async () => {
  const order = { ...ORDER, paymentMethod: "razorpay", paymentStatus: "confirmed", status: "served", autoAdvanced: true, tableId: null, queueNo: 3 };
  const page = await mount(`http://localhost/c/instant-cafe/order/ABC123#t=${TOKEN}`, (url) =>
    url.includes("/config") ? reply(CONFIG) : reply({ order })
  );
  try {
    await settle();
    assert.match(page.text(), /Collect your order/);
    assert.match(page.text(), /collect your order at the counter/i);
    assert.doesNotMatch(page.text(), /Pay ₹/);
  } finally {
    await page.unmount();
  }
});

// --- Cashfree: back from the UPI app (or a reload) never offers Pay for a payment in flight ---------

const CF_CONFIG = { ...CONFIG, payments: { provider: "cashfree", gateway: true, mode: "sandbox", testMode: true } };
const CF_ORDER = { ...ORDER, paymentMethod: "cashfree", paymentStatus: "unpaid" };

test("Cashfree: reopening the order page after paying confirms first and never shows Pay", async () => {
  let verified = false;
  const page = await mount(`http://localhost/c/cf-cafe/t/1/order/ABC123#t=${TOKEN}`, (url) => {
    if (url.includes("/config")) return reply(CF_CONFIG);
    if (url.includes("/payment/cashfree/verify")) {
      verified = true;
      return reply({ ok: true, paymentStatus: "unpaid", state: "PENDING" });
    }
    return reply({ order: CF_ORDER });
  });
  try {
    await settle();
    assert.match(page.text(), /Confirming your payment/);
    assert.doesNotMatch(page.text(), /Pay ₹/, "no Pay button while the payment is being confirmed");
    assert.equal(verified, true, "the page asked our Worker for the real status");
    assert.equal(
      page.calls.some((c) => c.url.endsWith("/payment/cashfree") && c.method === "POST"),
      false,
      "opening the page never starts a payment"
    );
    assert.ok(page.calls.every((c) => !c.url.includes("?")), "nothing is read from or put in a query string");
  } finally {
    await page.unmount();
  }
});

test("Cashfree: when the Worker confirms the payment, the page shows it as paid", async () => {
  let paid = false;
  const page = await mount(`http://localhost/c/cf-cafe/order/ABC123#t=${TOKEN}`, (url) => {
    if (url.includes("/config")) return reply(CF_CONFIG);
    if (url.includes("/payment/cashfree/verify")) {
      paid = true;
      return reply({ ok: true, paymentStatus: "confirmed" });
    }
    return reply({ order: paid ? { ...CF_ORDER, paymentMethod: "upi", paymentStatus: "confirmed", paidAt: "2026-12-02T10:00:00.000Z" } : CF_ORDER });
  });
  try {
    await settle();
    await settle();
    assert.doesNotMatch(page.text(), /Pay ₹/);
    assert.doesNotMatch(page.text(), /Confirming your payment/);
    assert.match(page.text(), /Paid/);
  } finally {
    await page.unmount();
  }
});

test("Cashfree: a checkout opened but never paid offers Pay again (same Cashfree order on the server)", async () => {
  const page = await mount(`http://localhost/c/cf-cafe/order/ABC123#t=${TOKEN}`, (url) => {
    if (url.includes("/config")) return reply(CF_CONFIG);
    if (url.includes("/payment/cashfree/verify")) return reply({ ok: true, paymentStatus: "unpaid", state: "NOT_ATTEMPTED" });
    return reply({ order: CF_ORDER });
  });
  try {
    await settle();
    assert.match(page.text(), /by UPI/);
    assert.doesNotMatch(page.text(), /Confirming your payment/);
  } finally {
    await page.unmount();
  }
});

test("Cashfree on Android: one tap opens the UPI app chooser (upiApp intent), a double tap creates once, and coming back checks at once", async () => {
  const UNPAID = { ...CF_ORDER, paymentStarted: false };
  const made = [];
  const paid = [];
  window.Cashfree = () => ({
    create(kind, opts) {
      const handlers = {};
      const component = {
        kind,
        opts,
        on: (name, fn) => (handlers[name] = fn),
        mount: () => setTimeout(() => handlers.ready && handlers.ready(), 0),
        destroy() {},
      };
      made.push(component);
      return component;
    },
    pay(args) {
      paid.push(args);
      return new Promise(() => {}); // still in the UPI app
    },
    checkout() {
      throw new Error("the checkout should not open on Android");
    },
  });
  const realMatch = window.matchMedia;
  window.matchMedia = (q) => ({ matches: q.includes("coarse"), media: q, addEventListener() {}, removeEventListener() {} });
  const uaDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 (Linux; Android 14) Mobile" }, configurable: true });
  localStorage.setItem("cq_phone", "9876543210");
  let creates = 0;
  const page = await mount(`http://localhost/c/cf-cafe/order/ABC123#t=${TOKEN}`, (url) => {
    if (url.includes("/config")) return reply(CF_CONFIG);
    if (url.includes("/payment/cashfree/verify")) return reply({ ok: true, paymentStatus: "unpaid", state: "PENDING" });
    if (url.endsWith("/payment/cashfree")) {
      creates += 1;
      return reply({ payment: { provider: "cashfree", mode: "sandbox", paymentSessionId: "session_1", amount: 5000, currency: "INR", fresh: true } });
    }
    return reply({ order: UNPAID });
  });
  try {
    await settle();
    assert.equal(page.calls.filter((c) => c.url.includes("/verify")).length, 0, "a never-started payment shows Pay at once, no confirm round trip");
    const pay = [...page.container.querySelectorAll("button")].find((b) => /^Pay ₹50\.00 with UPI/.test(b.textContent.trim()));
    assert.ok(pay, "one big Pay with UPI button, using the saved number");
    await act(async () => {
      pay.click();
      pay.click();
    });
    await settle();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    await settle();
    assert.equal(creates, 1, "a double tap makes one payment request");
    assert.equal(made.length, 1);
    assert.equal(made[0].kind, "upiApp");
    assert.equal(made[0].opts.values.upiApp, "default");
    assert.equal(paid.length, 1);
    assert.equal(paid[0].paymentSessionId, "session_1");
    assert.equal(paid[0].paymentMethod, made[0]);
    assert.match(page.text(), /Waiting for your UPI app/);
    // Chrome may silently refuse to open the app when the tap was too long ago: a fresh tap opens it.
    const openBtn = [...page.container.querySelectorAll("button")].find((b) => /^Open UPI app to pay ₹50\.00/.test(b.textContent.trim()));
    assert.ok(openBtn, "an Open UPI app button is always there");
    await act(async () => {
      openBtn.click();
    });
    assert.equal(paid.length, 2, "the button opens the same session again");
    assert.equal(paid[1].paymentSessionId, "session_1");
    assert.equal(creates, 1, "and never creates another payment");
    assert.ok([...page.container.querySelectorAll("button")].some((b) => /Pay another way/.test(b.textContent)));
    const before = page.calls.filter((c) => c.url.includes("/verify")).length;
    await act(async () => {
      window.document.dispatchEvent(new window.Event("visibilitychange"));
    });
    await settle();
    assert.ok(page.calls.filter((c) => c.url.includes("/verify")).length > before, "back in the tab: checked straight away");
  } finally {
    delete window.Cashfree;
    window.matchMedia = realMatch;
    if (uaDesc) Object.defineProperty(globalThis, "navigator", uaDesc);
    localStorage.removeItem("cq_phone");
    await page.unmount();
  }
});
