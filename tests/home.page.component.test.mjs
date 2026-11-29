// The bare domain ("/") asks a guest to scan their café's QR code. It never looks a café up, never
// opens one by default and never lists cafés. DefaultCafe.jsx bundled with esbuild, run in jsdom.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-home-page");
const bundlePath = path.join(workDir, "home.bundle.mjs");

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><head><title>start</title></head><body></body></html>", { url: "http://localhost/" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { build } = await import("esbuild");
await mkdir(workDir, { recursive: true });
await build({
  entryPoints: [path.join(root, "src/pages/DefaultCafe.jsx")],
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
const { default: DefaultCafe } = await import(pathToFileURL(bundlePath).href);

test.after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

test("the bare domain asks guests to scan their café's QR code and looks nothing up", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, status: 200, text: async () => JSON.stringify({ slug: "primary-cafe", name: "Primary" }) };
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const rootNode = createRoot(container);
  await act(async () => rootNode.render(React.createElement(DefaultCafe)));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  try {
    const text = container.textContent;
    assert.match(text, /Scan the QR code at your café/);
    assert.match(text, /Corner Cup/);
    assert.deepEqual(calls, [], "no request: no café is looked up or opened");
    assert.equal(container.querySelectorAll("a").length, 0, "no links to any café or the operator console");
    assert.doesNotMatch(text, /Primary|primary-cafe/);
    assert.equal(document.title, "Corner Cup · Order from your table");
  } finally {
    await act(async () => rootNode.unmount());
    container.remove();
  }
});
