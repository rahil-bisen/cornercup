// Lite mode (src/lib/lite.js): which devices and connections get the still, loop-free version.

import test from "node:test";
import assert from "node:assert/strict";
import { detectLite } from "../src/lib/lite.js";

const strong = { hardwareConcurrency: 8, deviceMemory: 8, connection: { effectiveType: "4g", saveData: false } };
const win = (nav = {}, reduce = false) => ({
  navigator: { ...strong, ...nav },
  matchMedia: (q) => ({ matches: reduce && /prefers-reduced-motion: reduce/.test(q) }),
});

test("a capable phone on 4G is not lite", () => {
  assert.equal(detectLite(win()), false);
});

test("each weak signal on its own turns lite on", () => {
  assert.equal(detectLite(win({}, true)), true, "prefers-reduced-motion");
  assert.equal(detectLite(win({ connection: { saveData: true, effectiveType: "4g" } })), true, "Data Saver");
  for (const effectiveType of ["slow-2g", "2g", "3g"]) assert.equal(detectLite(win({ connection: { effectiveType } })), true, effectiveType);
  assert.equal(detectLite(win({ deviceMemory: 2 })), true, "2 GB");
  assert.equal(detectLite(win({ hardwareConcurrency: 4 })), true, "4 cores");
});

test("missing APIs (Safari, Firefox) count as unknown, not weak", () => {
  assert.equal(detectLite({ navigator: {}, matchMedia: () => ({ matches: false }) }), false);
  assert.equal(detectLite({ navigator: { hardwareConcurrency: 8 } }), false, "no matchMedia");
  assert.equal(detectLite(null), false);
});
