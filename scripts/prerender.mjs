#!/usr/bin/env node
// After `vite build` and `vite build --ssr src/entry-server.jsx`, writes every page that search engines
// should read as finished HTML:
//   - dist/home.html: the homepage rendered inside <div id="root">, its stylesheet linked and its script
//     preloaded, plus public/intro-gate.js and the FAQ as structured data. The Worker serves it for "/".
//   - dist/p/<page>.html for the company pages (about, contact, terms, privacy, refund-policy): the app
//     shell with that page rendered in and its own title, description and canonical. The app hydrates it.
//   - dist/p/<path>.html for the static marketing pages (src/seo): complete documents with no app script.
//   - dist/sitemap.xml listing every indexable page, with images.
// dist/index.html itself stays the empty shell every other app page loads. The build fails if the pages
// rendered here and the Worker's list (worker/seo-routes.js) disagree.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { INFO_PATHS, SEO_PATHS } from "../worker/seo-routes.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const template = readFileSync(path.join(dist, "index.html"), "utf8");
const manifest = JSON.parse(readFileSync(path.join(dist, ".vite", "manifest.json"), "utf8"));
const ssr = await import(pathToFileURL(path.join(root, "dist-ssr", "entry-server.js")).href);
const SITE = "https://cornerqr.in";
const PUBLISHED = "2026-12-03";

function entry(key) {
  const chunk = manifest[key];
  if (!chunk) throw new Error(`The build manifest has no entry for ${key}`);
  return chunk;
}
function cssOf(key) {
  const css = new Set();
  const collect = (k) => {
    const chunk = manifest[k];
    // Shared chunks first, so a page's own stylesheet comes last and wins.
    for (const imported of (chunk && chunk.imports) || []) collect(imported);
    for (const file of (chunk && chunk.css) || []) css.add(file);
  };
  collect(key);
  // A stylesheet several pages share (home.css) goes before a page's own, so the page's own wins.
  const uses = (file) => Object.values(manifest).filter((c) => (c.css || []).includes(file)).length;
  return [...css].sort((a, b) => uses(b) - uses(a));
}
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const ldJson = (data) => JSON.stringify(data).replace(/</g, "\\u003c");
function write(file, html) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, html);
}

// React warns once per router <Link> that useLayoutEffect does nothing on the server; that is expected
// here (the effect runs after hydration), so drop just that warning to keep the build log readable.
const consoleError = console.error;
console.error = (message, ...rest) => {
  if (typeof message === "string" && message.includes("useLayoutEffect does nothing on the server")) return;
  consoleError(message, ...rest);
};

if (!template.includes('<div id="root"></div>')) throw new Error('dist/index.html has no empty <div id="root"></div>');

// The app shell with another page's title, description and canonical.
function shellFor(pagePath, title, description) {
  const url = `${SITE}${pagePath}`;
  const swap = (html, re, value) => {
    if (!re.test(html)) throw new Error(`dist/index.html has no ${re}`);
    return html.replace(re, value);
  };
  let html = template;
  html = swap(html, /<title>[^<]*<\/title>/, `<title>${escAttr(title)}</title>`);
  html = swap(html, /<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${escAttr(description)}" />`);
  html = swap(html, /<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url}" />`);
  html = swap(html, /<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${escAttr(title)}" />`);
  html = swap(html, /<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${escAttr(description)}" />`);
  html = swap(html, /<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${url}" />`);
  return html;
}

// ---- homepage ----
const home = entry("src/pages/Home.jsx");
const homeFaq = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "@id": `${SITE}/#faq`,
  inLanguage: "en-IN",
  mainEntity: ssr.HOME.faqs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
};
// The shell already links the app's own stylesheet; link only what a page adds.
const inShell = (file) => template.includes(`/${file}`);
const homeCss = cssOf("src/pages/Home.jsx").filter((f) => !inShell(f));
const homeHead = [
  // Blocking on purpose: it must run before the first paint.
  `<script src="/intro-gate.js"></script>`,
  ...homeCss.map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`),
  `<link rel="modulepreload" crossorigin href="/${home.file}">`,
  `<script type="application/ld+json">${ldJson(homeFaq)}</script>`,
].join("\n    ");
const homeMarkup = ssr.render();
write(
  path.join(dist, "home.html"),
  template.replace("</head>", `    ${homeHead}\n  </head>`).replace('<div id="root"></div>', `<div id="root">${homeMarkup}</div>`)
);

// ---- company pages (hydrated by the app) ----
const info = entry("src/pages/Info.jsx");
const infoCss = cssOf("src/pages/Info.jsx").filter((f) => !inShell(f));
const infoPages = ssr.renderInfoPages();
for (const page of infoPages) {
  const head = [...infoCss.map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`), `<link rel="modulepreload" crossorigin href="/${info.file}">`].join("\n    ");
  const html = shellFor(page.path, page.title, page.description)
    .replace("</head>", `    ${head}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${page.markup}</div>`);
  write(path.join(dist, "p", `${page.path}.html`), html);
}

// ---- static marketing pages ----
const seoCss = cssOf("src/seo/styles.js");
const toolScript = entry("src/seo/tool.js").file;
const seoPages = ssr.seoPages();
for (const page of seoPages) {
  const head = page.head({ css: seoCss, scripts: page.script === "tool" ? [toolScript] : [] });
  const html = `<!doctype html>
<html lang="${page.lang === "hi" ? "hi-IN" : "en-IN"}">
  <head>
    ${head}
  </head>
  <body>
    ${page.markup}
  </body>
</html>
`;
  write(path.join(dist, "p", `${page.path}.html`), html);
}
console.error = consoleError;

// ---- every route has a page and every page a route ----
const built = new Set([...infoPages.map((p) => p.path), ...seoPages.map((p) => p.path)]);
const routed = new Set([...INFO_PATHS, ...SEO_PATHS]);
const missing = [...routed].filter((p) => !built.has(p));
const unrouted = [...built].filter((p) => !routed.has(p));
if (missing.length || unrouted.length) {
  throw new Error(`worker/seo-routes.js and the rendered pages disagree. No page for: ${missing.join(", ") || "-"}. No route for: ${unrouted.join(", ") || "-"}`);
}

// ---- sitemap ----
const urls = [
  { loc: `${SITE}/`, lastmod: PUBLISHED, priority: "1.0", images: [] },
  ...seoPages.filter((p) => !p.noindex).map((p) => ({ loc: `${SITE}${p.path}`, lastmod: p.lastmod, priority: p.path.startsWith("/guides/") || p.path.startsWith("/qr-menu/") ? "0.6" : "0.8", images: p.images })),
  ...infoPages.map((p) => ({ loc: `${SITE}${p.path}`, lastmod: PUBLISHED, priority: ["/about", "/contact"].includes(p.path) ? "0.5" : "0.3", images: [] })),
];
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls
  .map((u) => {
    const seen = new Set();
    const images = u.images
      .filter((img) => !seen.has(img.src) && seen.add(img.src))
      .map((img) => `\n    <image:image><image:loc>${SITE}${img.src}</image:loc></image:image>`)
      .join("");
    return `  <url><loc>${xmlEsc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><priority>${u.priority}</priority>${images}</url>`;
  })
  .join("\n")}
</urlset>
`;
writeFileSync(path.join(dist, "sitemap.xml"), sitemap);

console.log(
  `prerendered: homepage (${(homeMarkup.length / 1024).toFixed(1)} KB), ${infoPages.length} company pages, ${seoPages.length} static pages; sitemap lists ${urls.length} URLs`
);
