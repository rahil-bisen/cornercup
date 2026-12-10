import test from "node:test";
import assert from "node:assert/strict";
import { stepSurface } from "../src/lib/sodaFill.js";

test("soda surface: a splash settles back to calm and never blows up", () => {
  const n = 200, h = new Float32Array(n), v = new Float32Array(n);
  for (let i = 95; i < 105; i++) v[i] = -400;
  let peak = 0;
  for (let s = 0; s < 600; s++) { stepSurface(h, v, 1 / 60); for (const x of h) peak = Math.max(peak, Math.abs(x)); }
  assert.ok(Number.isFinite(peak) && peak < 200, `unstable: peak ${peak}`);
  assert.ok(Math.max(...h.map(Math.abs)) < 1, "surface did not settle after 10 s");
});
