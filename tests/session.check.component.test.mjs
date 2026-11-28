// The staff screens' session check: only a 401/403 signs the screen out. A timeout, a 5xx or a dropped
// connection keeps the session, shows "reconnecting" and retries until the server answers. The real
// hook runs in React with jsdom against a stubbed fetch, with short delays in place of 5 s / 10 min.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const workDir = path.join(here, ".tmp-session-check");
const bundlePath = path.join(workDir, "session-check.bundle.mjs");

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/c/x/owner" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { build } = await import("esbuild");
await mkdir(workDir, { recursive: true });
await build({
  entryPoints: [path.join(root, "src/lib/sessionCheck.js")],
  outfile: bundlePath,
  bundle: true,
  format: "esm",
  platform: "browser",
  external: ["react", "react-dom", "react-dom/client"],
  logLevel: "silent",
});

const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { act } = await import("react");
const { useSessionCheck, isSignedOut, retryDelay } = await import(pathToFileURL(bundlePath).href);

test.after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const answer = (status, body = {}) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

// `script` is a list of answers for successive calls: a number is an HTTP status, "network" a dropped
// connection. The last entry repeats.
async function mount(script, { refreshMs = 40 } = {}) {
  const calls = [];
  globalThis.fetch = async () => {
    const step = script[Math.min(calls.length, script.length - 1)];
    calls.push(step);
    if (step === "network") throw new TypeError("Failed to fetch");
    return answer(step, step === 200 ? { ok: true, csrfToken: `csrf-${calls.length}` } : { error: "nope" });
  };
  const seen = [];
  const tokens = [];
  function Probe() {
    const state = useSessionCheck("/api/admin/session", (payload) => tokens.push(payload.csrfToken), {
      refreshMs,
      delays: [10, 10, 10],
    });
    seen.push(`${state.session}${state.reconnecting ? "+reconnecting" : ""}`);
    return null;
  }
  const container = document.createElement("div");
  const rootNode = createRoot(container);
  await act(async () => rootNode.render(React.createElement(Probe)));
  return {
    calls,
    tokens,
    last: () => seen[seen.length - 1],
    seen,
    // Small steps, because React applies the updates made inside one act() together when it ends, which
    // would hide a short-lived "reconnecting" render.
    settle: async (ms) => {
      for (let spent = 0; spent < ms; spent += 5) await act(() => wait(5));
    },
    unmount: () => act(async () => rootNode.unmount()),
  };
}

test("only 401 and 403 count as signed out", () => {
  assert.equal(isSignedOut({ status: 401 }), true);
  assert.equal(isSignedOut({ status: 403 }), true);
  for (const status of [0, 408, 429, 500, 502, 503, undefined]) assert.equal(isSignedOut({ status }), false, String(status));
  assert.equal(retryDelay(0), 5000);
  assert.equal(retryDelay(1), 15000);
  assert.equal(retryDelay(2), 30000);
  assert.equal(retryDelay(9), 60000, "then every minute");
});

test("a first check that gets 503 then a network error keeps retrying and signs in when it gets through", async () => {
  const page = await mount([503, "network", 200]);
  try {
    await page.settle(80);
    assert.ok(page.seen.includes("checking+reconnecting"), "it showed it was reconnecting");
    assert.ok(!page.seen.some((s) => s.startsWith("out")), "never sent to the sign-in screen");
    assert.equal(page.last().startsWith("in"), true);
    assert.equal(page.calls.slice(0, 3).join(","), "503,network,200");
  } finally {
    await page.unmount();
  }
});

test("a first check that gets 401 goes to sign-in at once", async () => {
  const page = await mount([401]);
  try {
    await page.settle(30);
    assert.equal(page.last(), "out");
    assert.equal(page.calls.length, 1, "no retry after a real sign-out answer");
  } finally {
    await page.unmount();
  }
});

test("a 10-minute refresh that times out or gets 5xx keeps the session and recovers", async () => {
  const page = await mount([200, 502, "network", 200]);
  try {
    await page.settle(150);
    assert.ok(page.seen.includes("in+reconnecting"), `reconnecting shown while signed in: ${page.seen.join(" ")} / ${page.calls.join(",")}`);
    assert.ok(!page.seen.includes("out"), "never signed out by a server error");
    assert.ok(page.tokens.length >= 2, "the CSRF token was refreshed after recovering");
    assert.equal(page.last(), "in");
  } finally {
    await page.unmount();
  }
});

test("a refresh that gets 403 signs the screen out", async () => {
  const page = await mount([200, 403]);
  try {
    await page.settle(100);
    assert.equal(page.last(), "out");
  } finally {
    await page.unmount();
  }
});
