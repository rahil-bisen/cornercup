// The per-line quantity limit: one rule decides whether an add happens, the fly-to-cart animation runs
// only when it did, and the menu and the server agree on the number.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_QTY, addIfAllowed, addToCart, canAdd, migrateCart, setLineQty } from "../src/lib/cartLines.js";
import { MAX_LINE_QTY, normalizeCheckoutBody } from "../worker/orders.js";

const item = { id: 7, available: true };

test("canAdd: below the limit yes, at it no, sold out no", () => {
  assert.equal(canAdd(item, 0), true);
  assert.equal(canAdd(item, MAX_QTY - 1), true);
  assert.equal(canAdd(item, MAX_QTY), false);
  assert.equal(canAdd(item, MAX_QTY + 3), false);
  assert.equal(canAdd({ ...item, available: false }, 0), false);
  assert.equal(canAdd(null, 0), false);
});

test("a refused add changes nothing and never calls flyToCart", () => {
  const calls = { add: 0, fly: 0 };
  const add = () => (calls.add += 1);
  const fly = () => (calls.fly += 1);
  assert.equal(addIfAllowed(item, MAX_QTY, add, fly), false);
  assert.equal(addIfAllowed({ ...item, available: false }, 0, add, fly), false);
  assert.deepEqual(calls, { add: 0, fly: 0 });
  assert.equal(addIfAllowed(item, 3, add, fly), true);
  assert.deepEqual(calls, { add: 1, fly: 1 });
});

test("25 taps on + give exactly 20 adds and 20 animations", () => {
  let cart = {};
  let flies = 0;
  for (let i = 0; i < 25; i += 1) {
    const current = cart["7"] ? cart["7"].qty : 0;
    addIfAllowed(item, current, () => (cart = addToCart(cart, 7, [], 1)), () => (flies += 1));
  }
  assert.equal(cart["7"].qty, MAX_QTY);
  assert.equal(flies, MAX_QTY);
});

test("saved and set quantities are clamped to the limit", () => {
  assert.equal(migrateCart({ 7: 99 })["7"].qty, MAX_QTY);
  assert.equal(migrateCart({ x: { itemId: 7, optionIds: [], qty: 50 } })["7"].qty, MAX_QTY);
  assert.equal(setLineQty({ 7: { itemId: 7, optionIds: [], qty: 20 } }, "7", 21)["7"].qty, MAX_QTY);
});

test("the menu and the server use the same limit", () => {
  assert.equal(MAX_QTY, MAX_LINE_QTY);
  const normalized = normalizeCheckoutBody({ items: [{ itemId: 7, qty: 30 }] }, { counter: true });
  assert.equal(normalized.lines[0].qty, MAX_LINE_QTY);
});
