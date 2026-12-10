// The guest menu page's embedded first data (worker/boot.js): exactly what the public config and menu
// routes give a guest with no cookie, nothing more, and safe inside a <script> element.
import test from "node:test";
import assert from "node:assert/strict";
import { bootScript, bootTarget, injectBoot } from "../worker/boot.js";

const H = process.env.HARNESS_URL || "http://127.0.0.1:8789";
const skip = (await fetch(`${H}/api/health`).then((r) => r.status < 600).catch(() => false)) ? false : `harness not reachable at ${H}`;
const post = async (path, body) =>
  (await fetch(`${H}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) })).json();
const get = (path) => fetch(`${H}${path}`).then((r) => r.json());

test("only guest menu pages get boot data, with the table from the path or the query", () => {
  const at = (path) => bootTarget(new URL(path, "https://cornerqr.in"));
  assert.deepEqual(at("/c/chai-kona/t/4"), { slug: "chai-kona", table: "4" });
  assert.deepEqual(at("/c/chai-kona/menu?table=12"), { slug: "chai-kona", table: "12" });
  assert.deepEqual(at("/c/chai-kona/menu"), { slug: "chai-kona", table: "" });
  assert.deepEqual(at("/c/chai-kona/menu?table=1;drop"), { slug: "chai-kona", table: "" });
  for (const path of ["/", "/c/chai-kona", "/c/chai-kona/owner", "/c/chai-kona/t/4/order/ABCD12", "/pricing"]) assert.equal(at(path), null, path);
});

test("the embedded JSON cannot close its <script> element, and reads back unchanged", () => {
  const data = { slug: "x", config: { cafe: { name: "</script><script>alert(1)</script> <!--  " } }, menus: {} };
  const tag = bootScript(data);
  const inner = tag.slice(tag.indexOf(">") + 1, tag.lastIndexOf("</script>"));
  assert.ok(!/<\/script/i.test(inner) && !inner.includes("<!--") && !inner.includes("<"), "no raw '<' inside");
  assert.deepEqual(JSON.parse(inner), data);
  const page = injectBoot("<html><head><title>t</title></head><body></body></html>", data);
  assert.equal(page.match(/<\/script>/g).length, 1, "exactly one closing tag: ours");
  assert.ok(page.indexOf('id="cq-boot"') < page.indexOf("</head>"));
  assert.equal(injectBoot("<html><head></head></html>", null), "<html><head></head></html>", "no data, page unchanged");
});

test("boot data equals the public config and menu answers and carries nothing owner-only", { skip, timeout: 60_000 }, async () => {
  const cafe = await post("/seed", { serviceMode: "tables" });
  try {
    const { boot, html } = await post("/boot-probe", { path: `/c/${cafe.slug}/t/1` });
    assert.ok(boot, "boot data for a real café and table");
    assert.equal(boot.slug, cafe.slug);
    assert.deepEqual(boot.config, await get(`/api/cafes/${cafe.slug}/config`));
    assert.deepEqual(Object.keys(boot.menus), ["/api/menu?table=1"], "keyed by the path the page will ask for");
    assert.deepEqual(boot.menus["/api/menu?table=1"], await get(`/api/cafes/${cafe.slug}/menu?table=1`));
    const text = JSON.stringify(boot);
    for (const secret of ["pass_hash", "password", "totp", "mfa", "session", "auth_version", "owner_auth", "track_nonce", "argon2", "pbkdf2"]) {
      assert.ok(!text.toLowerCase().includes(secret), `no ${secret}`);
    }
    assert.ok(html.includes('<script type="application/json" id="cq-boot">'));

    const unknown = await post("/boot-probe", { path: "/c/no-such-cafe-here/t/1" });
    assert.equal(unknown.boot, null, "an unknown café gets no boot data");
    const noTable = await post("/boot-probe", { path: `/c/${cafe.slug}/t/999999` });
    assert.ok(!noTable.boot || Object.keys(noTable.boot.menus).length === 0, "an unknown table embeds no menu");
  } finally {
    await post("/clean", { cafeId: cafe.cafeId });
  }
});
