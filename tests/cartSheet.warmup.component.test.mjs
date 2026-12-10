// The cart sheet's one-time warm-up copy (src/components/CartSheet.jsx): laid out once while the phone is
// idle so the first real open is fast. It must never take focus, make the menu inert, or stay in the page.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-cartsheet");
const bundlePath = path.join(workDir, "cartsheet.bundle.mjs");

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", pretendToBeVisual: true });
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Node = window.Node;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
try {
  Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });
} catch {
  /* Node's own navigator is fine */
}
// Idle callbacks are run by hand, so the test decides when the phone is "idle".
const idle = [];
window.requestIdleCallback = (fn) => idle.push(fn);
window.cancelIdleCallback = () => {};

const { build } = await import("esbuild");
await mkdir(workDir, { recursive: true });
await build({
  entryPoints: [path.join(root, "src/components/CartSheet.jsx")],
  outfile: bundlePath,
  bundle: true,
  format: "esm",
  platform: "browser",
  jsx: "automatic",
  external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"],
  logLevel: "silent",
});
test.after(() => rm(workDir, { recursive: true, force: true }));

const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { act } = await import("react-dom/test-utils");
const { default: CartSheet } = await import(pathToFileURL(bundlePath).href);

const lines = [{ key: "1", item: { id: 1, name: "Masala Chai", price: 40 }, qty: 2, unitCents: 4000, options: [] }];
const props = { lines, onQty() {}, onClose() {}, onPlace() {}, total: 80, tableLabel: "Table 1" };

test("the warm-up copy appears once while idle, takes no focus, makes nothing inert, and goes away", async () => {
  const opener = document.createElement("button");
  const host = document.createElement("div");
  document.body.append(opener, host);
  opener.focus();
  const seen = [];
  // The copy is added and removed within one commit, so it is caught in the mutation records.
  new window.MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n.classList && n.classList.contains("sheet-ghost")) seen.push(n.getAttribute("aria-hidden"));
  }).observe(host, { childList: true, subtree: true });

  const app = createRoot(host);
  await act(async () => app.render(React.createElement(CartSheet, { ...props, open: false })));
  assert.equal(host.querySelector(".sheet-ghost"), null, "nothing before the phone is idle");
  assert.equal(idle.length, 1);
  await act(async () => idle.shift()());
  await new Promise((r) => setTimeout(r, 0));

  assert.deepEqual(seen.slice(0, 1), ["true"], "the copy was rendered, hidden from screen readers");
  assert.equal(host.querySelector(".sheet-ghost"), null, "and removed again");
  assert.equal(document.activeElement, opener, "focus never moved");
  assert.equal(opener.hasAttribute("inert"), false, "the page was never made inert");

  // The real open still behaves as before: the dialog shows and the page behind it is inert.
  await act(async () => app.render(React.createElement(CartSheet, { ...props, open: true })));
  assert.ok(host.querySelector('[role="dialog"]'));
  assert.equal(opener.hasAttribute("inert"), true);
  assert.equal(idle.length, 0, "the warm-up runs only once");
  await act(async () => app.unmount());
});
