// public/intro-gate.js decides, before first paint, whether to cover the homepage for the intro.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../public/intro-gate.js", import.meta.url), "utf8");

function covers({ pathname = "/", reduced = false, seen = null, blocked = false } = {}) {
  let added = false;
  vm.runInNewContext(source, {
    location: { pathname },
    matchMedia: () => ({ matches: reduced }),
    navigator: {},
    sessionStorage: { getItem: () => { if (blocked) throw new Error("blocked"); return seen; } },
    document: { documentElement: { classList: { add: (name) => (added = name === "cq-intro-wait") } } },
  });
  return added;
}

test("the intro gate covers only a first homepage visit with motion allowed", () => {
  assert.equal(covers(), true);
  assert.equal(covers({ seen: "1" }), false);
  assert.equal(covers({ reduced: true }), false);
  assert.equal(covers({ pathname: "/about" }), false);
  assert.equal(covers({ blocked: true }), false);
});
