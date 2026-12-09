import test from "node:test";
import assert from "node:assert/strict";
import { buildScene } from "../src/pages/qrCup.js";

test("QR cubes: every cube becomes either part of the cup or steam, none twice", () => {
  const { cubes, M, K } = buildScene();
  assert.ok(M >= 250 && M <= 450, `unexpected cube count ${M}`);
  const cup = cubes.filter((c) => c.cup), steam = cubes.filter((c) => c.steam >= 0);
  assert.equal(cup.length, K);
  assert.equal(cup.length + steam.length, M);
  assert.equal(new Set(cup.map((c) => c.cup)).size, K, "two cubes share a cup slot");
  assert.ok(steam.length >= 20, "not enough cubes left for steam");
});
