// The menu's "continue your order" bar (src/lib/activeOrder.js comebackDecision): shown only for an
// order the server says is still open, and the remembered entry is forgotten only when the server
// says the order is over or isn't this guest's, never because the phone was offline.
import test from "node:test";
import assert from "node:assert/strict";
import { comebackDecision } from "../src/lib/activeOrder.js";

const order = (over) => ({ id: "ABC123", status: "new", paymentStatus: "unpaid", dueCents: 23000, canAddItems: true, ...over });
const failed = (status) => ({ error: Object.assign(new Error("x"), status === undefined ? {} : { status }) });

test("an open order shows the bar, paid or unpaid", () => {
  assert.deepEqual(comebackDecision({ order: order() }), { show: true, clear: false });
  assert.deepEqual(comebackDecision({ order: order({ status: "ready", paymentStatus: "confirmed", dueCents: 0 }) }), { show: true, clear: false });
});

test("served, cancelled or another day's order hides the bar and forgets it", () => {
  // The server reports all three as canAddItems: false.
  for (const status of ["served", "cancelled", "preparing"]) {
    assert.deepEqual(comebackDecision({ order: order({ status, canAddItems: false }) }), { show: false, clear: true }, status);
  }
});

test("not found or not this guest's: hide and forget", () => {
  for (const status of [401, 403, 404, 410]) assert.deepEqual(comebackDecision(failed(status)), { show: false, clear: true }, String(status));
});

test("no answer (offline, timeout, rate limit, server error): hide but keep it for next time", () => {
  for (const status of [undefined, 408, 429, 500, 503]) assert.deepEqual(comebackDecision(failed(status)), { show: false, clear: false }, String(status));
  assert.deepEqual(comebackDecision({}), { show: false, clear: false });
});
