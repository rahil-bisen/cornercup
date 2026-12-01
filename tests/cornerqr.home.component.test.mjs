// The CornerQR homepage (src/pages/Home.jsx) is what the bare domain "/" renders. It is a marketing page:
// it must render on its own, look nothing up, keep the title, and keep its link to the live demo menu.
// Home.jsx is bundled with esbuild and run in jsdom, like the other component tests.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-cornerqr-home");
const bundlePath = path.join(workDir, "home.bundle.mjs");

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><head><title>start</title></head><body></body></html>", { url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { build } = await import("esbuild");
await mkdir(workDir, { recursive: true });
await build({
  entryPoints: [path.join(root, "src/pages/Home.jsx")],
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
const { act } = await import("react");
const { default: Home } = await import(pathToFileURL(bundlePath).href);

test.after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

test("the CornerQR homepage renders, looks nothing up and links to the demo menu", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, text: async () => "{}" };
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const rootNode = createRoot(container);
  await act(async () => rootNode.render(React.createElement(Home)));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  try {
    assert.match(container.textContent, /CornerQR/);
    assert.equal(document.title, "CornerQR — QR ordering for cafés");
    assert.deepEqual(calls, [], "no request: the homepage needs no café or API");
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    assert.ok(hrefs.includes("/c/counter-cafe/menu"), "the demo menu link is there");
    assert.ok(!hrefs.some((h) => /operator/.test(h || "")), "no public link to the operator console");
  } finally {
    await act(async () => rootNode.unmount());
    container.remove();
  }
});
