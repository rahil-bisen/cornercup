// Menu photo shrinking before upload (src/lib/shrinkPhoto.js).
import test from "node:test";
import assert from "node:assert/strict";
import { shrinkSize } from "../src/lib/shrinkPhoto.js";

test("shortest side becomes 360px, keeping the shape", () => {
  assert.deepEqual(shrinkSize(4000, 3000), { width: 480, height: 360 });
  assert.deepEqual(shrinkSize(1080, 1920), { width: 360, height: 640 });
});

test("small photos are never enlarged", () => {
  assert.deepEqual(shrinkSize(300, 200), { width: 300, height: 200 });
});
