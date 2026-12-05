// The static marketing pages (src/seo): every route has a finished page with its own title, description,
// H1 and canonical; the structured data parses; the long pages are long enough; and the free generator's
// menu format reads what café owners actually type.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { parseMenu } from "../src/seo/menuText.js";
import { SEO_PATHS, isPrerenderedPath } from "../worker/seo-routes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const outfile = path.join(here, ".tmp-seo", "render.bundle.mjs");
await mkdir(path.dirname(outfile), { recursive: true });
await build({
  entryPoints: [path.join(here, "..", "src", "seo", "render.jsx")],
  outfile,
  bundle: true,
  format: "esm",
  platform: "node",
  jsx: "automatic",
  loader: { ".css": "empty" },
  external: ["react", "react-dom", "react-dom/server", "react/jsx-runtime", "react-router-dom"],
  logLevel: "silent",
});
const { seoPages } = await import(pathToFileURL(outfile).href);

const silence = console.error;
console.error = (m, ...rest) => (typeof m === "string" && m.includes("useLayoutEffect") ? undefined : silence(m, ...rest));
const pages = seoPages();
console.error = silence;
const heads = new Map(pages.map((p) => [p.path, p.head({ css: ["assets/seo.css"], scripts: p.script === "tool" ? ["assets/tool.js"] : [] })]));
const words = (html) => ((html.match(/<article[\s\S]*<\/article>/) || [""])[0].replace(/<[^>]+>/g, " ").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length);
const indexable = pages.filter((p) => !p.noindex);

test("every routed path has exactly one page, and every page is routed", () => {
  assert.deepEqual(pages.map((p) => p.path).sort(), [...SEO_PATHS].sort());
  for (const p of pages) assert.equal(isPrerenderedPath(p.path), true, p.path);
  assert.equal(isPrerenderedPath("/qr-code-menu/"), false, "the slash form is redirected, not served");
});

test("each indexable page has its own title, description, H1 and a canonical to itself", () => {
  for (const key of ["title", "description", "h1"]) {
    const values = indexable.map((p) => p[key]);
    assert.equal(new Set(values).size, values.length, `${key}s are unique`);
  }
  for (const p of indexable) {
    const head = heads.get(p.path);
    assert.ok(p.title.length <= 65, `${p.path} title is ${p.title.length} chars`);
    assert.ok(p.description.length >= 70 && p.description.length <= 170, `${p.path} description is ${p.description.length} chars`);
    assert.ok(head.includes(`<link rel="canonical" href="https://cornerqr.in${p.path}"`), `${p.path} canonical`);
    assert.match(head, /<meta property="og:image" content="https:\/\/cornerqr\.in\/og\/[a-z0-9-]+\.jpg"/, `${p.path} og:image`);
    assert.match(head, /<meta name="robots" content="index,follow/);
    assert.equal((p.markup.match(/<h1[\s>]/g) || []).length, 1, `${p.path} has one H1`);
  }
  assert.match(heads.get("/m"), /<meta name="robots" content="noindex,follow"/);
});

test("the structured data parses and has the types each page needs", () => {
  for (const p of pages) {
    const blocks = [...heads.get(p.path).matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const types = new Set(blocks.flatMap((b) => (b["@graph"] || [b]).map((n) => n["@type"])));
    if (p.noindex) continue; // /m shows someone's own menu: nothing to describe to search engines
    for (const t of ["Organization", "WebSite", "BreadcrumbList"]) assert.ok(types.has(t), `${p.path} has ${t}`);
    if (p.path.startsWith("/guides/")) assert.ok(types.has("Article"), `${p.path} has Article`);
    if (p.markup.includes("<details")) assert.ok(types.has("FAQPage"), `${p.path} has FAQPage for its questions`);
  }
});

test("Hindi and English QR menu pages point at each other with hreflang", () => {
  for (const path of ["/qr-code-menu", "/hi/qr-code-menu"]) {
    const head = heads.get(path);
    assert.ok(head.includes('hreflang="en-IN" href="https://cornerqr.in/qr-code-menu"'), path);
    assert.ok(head.includes('hreflang="hi-IN" href="https://cornerqr.in/hi/qr-code-menu"'), path);
    assert.ok(head.includes('hreflang="x-default" href="https://cornerqr.in/qr-code-menu"'), path);
  }
});

test("landing pages run 700-1200 words and guides 1000-1500, with no paragraph copied between pages", () => {
  const landing = ["/qr-code-menu", "/digital-menu", "/qr-ordering-system", "/cafe-menu-qr", "/kitchen-display", "/pricing", "/hi/qr-code-menu"];
  for (const p of pages) {
    const n = words(p.markup);
    if (landing.includes(p.path)) assert.ok(n >= 700 && n <= 1200, `${p.path}: ${n} words`);
    if (p.path.startsWith("/guides/")) assert.ok(n >= 1000 && n <= 1500, `${p.path}: ${n} words`);
  }
  const seen = new Map();
  for (const p of pages) {
    for (const [, text] of p.markup.matchAll(/<p[^>]*>([^<]{120,})<\/p>/g)) {
      assert.ok(!seen.has(text) || seen.get(text) === p.path, `"${text.slice(0, 50)}…" is on ${seen.get(text)} and ${p.path}`);
      seen.set(text, p.path);
    }
  }
});

test("every image has alt text and a size, so nothing shifts as it loads", () => {
  for (const p of pages) {
    for (const [img] of p.markup.matchAll(/<img[^>]*>/g)) {
      assert.match(img, /alt="[^"]{10,}"/, `${p.path}: ${img}`);
      assert.match(img, /width="\d+"/, `${p.path}: ${img}`);
      assert.match(img, /height="\d+"/, `${p.path}: ${img}`);
    }
  }
});

test("the demo menu button on every page goes to the homepage's Try it yourself section", () => {
  const withCta = pages.filter((p) => p.markup.includes('class="seo-cta"'));
  assert.ok(withCta.length > 0);
  for (const p of withCta) {
    assert.match(p.markup, /href="\/#try"/, p.path);
    assert.ok(!p.markup.includes("/c/counter-cafe/menu"), `${p.path} still links to the demo café`);
  }
});

test("the generator reads prices however owners type them", () => {
  const menu = parseMenu("Chai Corner", "Hot drinks:\nMasala Chai 30\nFilter Coffee - ₹50\n\nSnacks\nSamosa (2 pcs) Rs. 40/-\nVeg Sandwich: 90.00\nCold Coffee INR 120.50");
  assert.equal(menu.name, "Chai Corner");
  assert.deepEqual(menu.sections.map((s) => s.title), ["Hot drinks", "Snacks"]);
  assert.deepEqual(menu.sections.flatMap((s) => s.items.map((i) => `${i.name}=${i.price}`)), [
    "Masala Chai=₹30",
    "Filter Coffee=₹50",
    "Samosa (2 pcs)=₹40",
    "Veg Sandwich=₹90",
    "Cold Coffee=₹120.50",
  ]);
  // The packed text reads back to the same menu, with the name on the first line.
  const again = parseMenu(null, menu.text);
  assert.deepEqual(again, menu);
});

test("a heading that ends in a number stays a heading when it ends in a colon; empty sections are dropped", () => {
  const menu = parseMenu("X", "Combos under 99:\nTea and bun 45\nEmpty section:\nDesserts:\nKulfi 60");
  assert.deepEqual(menu.sections.map((s) => [s.title, s.items.length]), [["Combos under 99", 1], ["Desserts", 1]]);
  assert.equal(parseMenu("", "").sections.length, 0);
});
