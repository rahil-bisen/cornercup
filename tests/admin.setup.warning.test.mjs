// Café setup warns the owner when the guest pages are missing contact details, since those pages now
// leave a missing detail out instead of showing "[Address]" or "[Phone]". Admin.jsx bundled with
// esbuild, run in jsdom.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-admin-setup");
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
const { default: Admin, missingContactDetails } = await import(pathToFileURL(bundlePath).href);

test.after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function json(body, status = 200) {
  return { ok: status < 400, status, text: async () => JSON.stringify(body) };
}

const SETTINGS = { cafeName: "Cafe", serviceMode: "tables", tzOffsetMin: 330, typicalWaitMin: 0 };

async function openSetup(contact) {
  globalThis.fetch = async (url) => {
    const rest = (String(url).match(/\/api\/cafes\/[^/]+\/(.*)$/) || [])[1] || "";
    if (rest === "config") return json({ currency: "INR", slug: "s", cafe: { name: "Cafe" }, service: { mode: "tables" }, payments: { gateway: false } });
    if (rest === "admin/session") return json({ ok: true, csrfToken: "csrf" });
    if (rest === "admin/orders") return json({ orders: [], statistics: null });
    if (rest === "admin/settings") return json({ slug: "s", settings: { ...SETTINGS, ...contact } });
    return json({});
  };
  window.history.replaceState({}, "", "/c/s/owner");
  window.localStorage.clear();
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const reactRoot = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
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
  const tab = [...container.querySelectorAll("button")].find((b) => b.textContent.trim() === "Café setup");
  await act(async () => tab.dispatchEvent(new window.MouseEvent("click", { bubbles: true })));
  await flush();
  return {
    warning: () => container.querySelector(".setup-warning")?.textContent.replace(/\s+/g, " ") || "",
    container,
    async unmount() {
      await act(async () => reactRoot.unmount());
      container.remove();
    },
  };
}

test("missingContactDetails names each blank detail", () => {
  assert.deepEqual(missingContactDetails({ contactAddress: "", contactPhone: " ", contactEmail: "a@b.c" }), ["address", "phone number"]);
  assert.deepEqual(missingContactDetails({ contactAddress: "x", contactPhone: "y", contactEmail: "z" }), []);
  assert.deepEqual(missingContactDetails(null), []);
});

test("Café setup warns when the guest pages are missing contact details", async () => {
  const page = await openSetup({ contactAddress: "", contactPhone: "", contactEmail: "" });
  try {
    assert.match(page.warning(), /no address, phone number and email address yet/);
  } finally {
    await page.unmount();
  }
});

test("no warning once every contact detail is set", async () => {
  const page = await openSetup({ contactAddress: "1 Road", contactPhone: "000", contactEmail: "a@b.c" });
  try {
    assert.equal(page.warning(), "");
  } finally {
    await page.unmount();
  }
});

test("Café setup shows the CornerQR plan card with a new-tab Pay link and WhatsApp help", async () => {
  const page = await openSetup({ contactAddress: "1 Road", contactPhone: "000", contactEmail: "a@b.c" });
  try {
    const card = page.container.querySelector(".plan-card");
    assert.ok(card, "the plan card is on Café setup");
    assert.match(card.textContent, /Your CornerQR plan/);
    assert.match(card.textContent, /₹299 per month after your 14-day free trial/);
    const pay = [...card.querySelectorAll("a")].find((a) => /Pay ₹299/.test(a.textContent));
    assert.equal(pay.getAttribute("href"), "https://payments.cashfree.com/forms/cornerqr-membership");
    assert.equal(pay.getAttribute("target"), "_blank");
    assert.equal(pay.getAttribute("rel"), "noopener noreferrer");
    const help = [...card.querySelectorAll("a")].find((a) => /WhatsApp us/.test(a.textContent));
    assert.equal(help.getAttribute("href"), "https://wa.me/917875908369");
    assert.equal(help.getAttribute("rel"), "noopener noreferrer");
  } finally {
    await page.unmount();
  }
});
