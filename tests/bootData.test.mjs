// The menu page's first data on the phone (src/lib/bootData.js): the page's embedded cq-boot first, then
// this phone's saved copy, and anything missing, corrupt or for another café falls back to the API.
import test from "node:test";
import assert from "node:assert/strict";

const memory = new Map();
globalThis.localStorage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => memory.set(k, String(v)),
  removeItem: (k) => memory.delete(k),
};
const { initialConfig, initialMenu, readBoot, readCache, resetBoot, saveCache } = await import("../src/lib/bootData.js");

const page = (text) => ({ getElementById: (id) => (id === "cq-boot" && text != null ? { textContent: text } : null) });
const boot = { slug: "chai-kona", config: { cafe: { name: "Chai Kona" } }, menus: { "/api/menu?table=1": { categories: ["boot"] } } };

test("valid boot data is read; missing, corrupt or another café's is ignored", () => {
  resetBoot();
  assert.deepEqual(readBoot("chai-kona", page(JSON.stringify(boot))), boot);
  resetBoot();
  assert.equal(readBoot("chai-kona", page(null)), null, "missing");
  resetBoot();
  assert.equal(readBoot("chai-kona", page("{not json")), null, "corrupt");
  resetBoot();
  assert.equal(readBoot("chai-kona", page(JSON.stringify({ slug: "chai-kona", menus: {} }))), null, "no config");
  resetBoot();
  assert.equal(readBoot("other-cafe", page(JSON.stringify(boot))), null, "another café's page data");
  resetBoot();
});

test("with no boot data and no saved copy there is nothing to show, so the page uses the API", () => {
  memory.clear();
  resetBoot();
  readBoot("chai-kona", page(null));
  assert.equal(initialConfig("chai-kona"), null);
  assert.equal(initialMenu("chai-kona", "/api/menu?table=1"), null);
});

test("a saved copy is shown on the next visit, then replaced by the fresh answer", () => {
  memory.clear();
  resetBoot();
  readBoot("chai-kona", page(null));
  saveCache("chai-kona", { config: { cafe: { name: "Old name" } } });
  saveCache("chai-kona", { path: "/api/menu?table=1", menu: { price: 40 } });
  assert.equal(initialConfig("chai-kona").cafe.name, "Old name", "stale copy shown at once");
  assert.deepEqual(initialMenu("chai-kona", "/api/menu?table=1"), { price: 40 });
  // The background refresh answers with new prices; the saved copy follows it.
  saveCache("chai-kona", { path: "/api/menu?table=1", menu: { price: 45 } });
  saveCache("chai-kona", { config: { cafe: { name: "New name" } } });
  assert.deepEqual(initialMenu("chai-kona", "/api/menu?table=1"), { price: 45 });
  assert.equal(initialConfig("chai-kona").cafe.name, "New name");
  assert.equal(initialMenu("other-cafe", "/api/menu?table=1"), null, "one café's copy never shows for another");
});

test("embedded data wins over the saved copy; a corrupt saved copy is ignored", () => {
  memory.clear();
  saveCache("chai-kona", { config: { cafe: { name: "Saved" } }, path: "/api/menu?table=1", menu: { categories: ["saved"] } });
  resetBoot();
  readBoot("chai-kona", page(JSON.stringify(boot)));
  assert.equal(initialConfig("chai-kona").cafe.name, "Chai Kona");
  assert.deepEqual(initialMenu("chai-kona", "/api/menu?table=1"), { categories: ["boot"] });
  assert.deepEqual(initialMenu("chai-kona", "/api/menu?table=2"), null, "a table the page did not embed and was never saved");
  memory.set("cq_menu_cache:chai-kona", "{broken");
  assert.equal(readCache("chai-kona"), null);
  resetBoot();
});

test("only a few tables are kept per café, oldest first out", () => {
  memory.clear();
  saveCache("chai-kona", { config: { cafe: {} } });
  for (let t = 1; t <= 6; t += 1) saveCache("chai-kona", { path: `/api/menu?table=${t}`, menu: { t } });
  const kept = Object.keys(readCache("chai-kona").menus).sort();
  assert.deepEqual(kept, ["/api/menu?table=3", "/api/menu?table=4", "/api/menu?table=5", "/api/menu?table=6"]);
});
