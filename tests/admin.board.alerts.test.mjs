// The owner board's new-order alerts: it keeps checking for orders while the screen is hidden, sound is
// on unless the owner turned it off, and when the browser holds audio until a tap the board says so
// with a "Tap to enable sound" button. Admin.jsx bundled with esbuild, run in jsdom.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-admin-alerts");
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

// A stand-in for the Web Audio API whose starting state the test chooses.
// The board keeps one AudioContext per page, so each test closes the previous test's context.
let installedContexts = [];
function installAudio(startState) {
  for (const ctx of installedContexts) ctx.state = "closed";
  const contexts = [];
  installedContexts = contexts;
  class FakeAudioContext {
    constructor() {
      this.state = startState;
      this.currentTime = 0;
      this.destination = {};
      this.resumes = 0;
      this.notes = 0;
      contexts.push(this);
    }
    async resume() {
      this.resumes += 1;
      this.state = "running";
    }
    createOscillator() {
      const ctx = this;
      return { type: "", frequency: {}, connect: (node) => node, start() { ctx.notes += 1; }, stop() {} };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (node) => node };
    }
  }
  window.AudioContext = FakeAudioContext;
  return contexts;
}

function setVisibility(state) {
  Object.defineProperty(window.document, "visibilityState", { value: state, configurable: true });
  window.document.dispatchEvent(new window.Event("visibilitychange"));
}

async function mount({ stored } = {}) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const rest = (String(url).match(/\/api\/cafes\/[^/]+\/(.*)$/) || [])[1] || "";
    calls.push(rest);
    if (rest === "config") return json({ currency: "INR", slug: "s", cafe: { name: "Cafe" }, service: { mode: "tables" }, payments: { gateway: false } });
    if (rest === "admin/session") return json({ ok: true, csrfToken: "csrf" });
    if (rest === "admin/orders") return json({ orders: [], statistics: null });
    return json({});
  };
  window.history.replaceState({}, "", "/c/s/owner");
  window.localStorage.clear();
  if (stored) window.localStorage.setItem("board_sound", stored);

  // Record the board's poll timer so the test can see whether hiding the screen stops it.
  const intervals = new Map();
  const cleared = new Set();
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => {
    const id = realSet(() => {}, 1 << 30);
    intervals.set(id, { fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => {
    cleared.add(id);
    realClear(id);
  };

  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const reactRoot = createRoot(container);
  const flush = async () => {
    for (let i = 0; i < 3; i += 1) {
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
  const button = (text) => [...container.querySelectorAll("button")].find((b) => b.textContent.includes(text));
  return {
    calls,
    container,
    flush,
    button,
    pollTimer: () => [...intervals.entries()].find(([, v]) => v.ms === 3000),
    cleared,
    async click(el) {
      await act(async () => {
        el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
      });
      await flush();
    },
    async unmount() {
      await act(async () => reactRoot.unmount());
      container.remove();
      globalThis.setInterval = realSet;
      globalThis.clearInterval = realClear;
      setVisibility("visible");
    },
  };
}

test("sound is on unless the owner switched it off", async () => {
  installAudio("running");
  const fresh = await mount();
  try {
    assert.ok(fresh.button("Sound on"), "on by default");
  } finally {
    await fresh.unmount();
  }
  const off = await mount({ stored: "off" });
  try {
    assert.ok(off.button("Sound off"), "an owner who turned it off keeps it off");
    assert.equal(off.container.querySelector(".sound-blocked"), null, "no prompt while sound is off");
  } finally {
    await off.unmount();
  }
});

test("when the browser holds audio, the board asks for a tap, and the tap unlocks it", async () => {
  const contexts = installAudio("suspended");
  const page = await mount();
  try {
    const banner = page.container.querySelector(".sound-blocked");
    assert.ok(banner, "the prompt is shown");
    assert.match(banner.textContent, /Tap to enable sound/);
    await page.click(page.button("Tap to enable sound"));
    assert.ok(contexts[0].resumes >= 1, "the audio was resumed by the tap");
    assert.equal(page.container.querySelector(".sound-blocked"), null, "the prompt goes away");
    assert.ok(contexts[0].notes > 0, "a test chime confirms it works");
  } finally {
    await page.unmount();
  }
});

test("audio that is allowed shows no prompt", async () => {
  installAudio("running");
  const page = await mount();
  try {
    assert.equal(page.container.querySelector(".sound-blocked"), null);
  } finally {
    await page.unmount();
  }
});

test("the board keeps checking for orders while the screen is hidden", async () => {
  installAudio("running");
  const page = await mount();
  try {
    const timer = page.pollTimer();
    assert.ok(timer, "the board polls every 3 seconds");
    setVisibility("hidden");
    await page.flush();
    assert.equal(page.cleared.has(timer[0]), false, "hiding the screen does not stop the poll");

    const before = page.calls.filter((c) => c === "admin/orders").length;
    await act(async () => timer[1].fn());
    await page.flush();
    assert.equal(page.calls.filter((c) => c === "admin/orders").length, before + 1, "a hidden board still asks for orders");

    setVisibility("visible");
    await page.flush();
    assert.equal(page.calls.filter((c) => c === "admin/orders").length, before + 2, "coming back refreshes at once");
  } finally {
    await page.unmount();
  }
});
