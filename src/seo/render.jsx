// Builds every static CornerQR page (landing, pricing, Hindi, city, guides, free tool) as HTML at build
// time. scripts/prerender.mjs calls seoPages() and writes each one to dist/p<path>.html.
// Each page gets its own title, description, canonical, Open Graph image, hreflang (where a translation
// exists) and structured data: Organization and WebSite everywhere, BreadcrumbList on every page,
// FAQPage where the page answers questions, Article on guides, SoftwareApplication on pricing.
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import Page, { Blocks, Faq, Related } from "./Page.jsx";
import { IMAGES } from "./images.js";
import { LANDING } from "./content/landing.js";
import { CITIES } from "./content/cities.js";
import { GUIDES_A } from "./content/guides-a.js";
import { GUIDES_B } from "./content/guides-b.js";
import { TOOL, VIEWER } from "./content/tool.js";
import { COMPANY } from "../pages/company.js";

export const SITE = "https://cornerqr.in";
export const PUBLISHED = "2026-12-03"; // first published; bump `updated` on a page when its text changes
const ORG_ID = `${SITE}/#organization`;
const SITE_ID = `${SITE}/#website`;

export const ORGANIZATION = {
  "@type": "Organization",
  "@id": ORG_ID,
  name: COMPANY.name,
  url: `${SITE}/`,
  logo: `${SITE}/apple-touch-icon.png`,
  email: COMPANY.email,
  telephone: `+91${COMPANY.phone}`,
  address: { "@type": "PostalAddress", streetAddress: "Police Nagar", addressLocality: "Nildoh", addressRegion: "Maharashtra", postalCode: "441110", addressCountry: "IN" },
};
export const WEBSITE = { "@type": "WebSite", "@id": SITE_ID, name: COMPANY.name, url: `${SITE}/`, inLanguage: "en-IN", publisher: { "@id": ORG_ID } };
export const SOFTWARE = {
  "@type": "SoftwareApplication",
  "@id": `${SITE}/#software`,
  name: COMPANY.name,
  url: `${SITE}/`,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  description: "QR code menu, ordering and UPI payments for cafés and restaurants in India: guests scan, order and pay from their phone, and orders land on the café's kitchen screen.",
  publisher: { "@id": ORG_ID },
  offers: [
    { "@type": "Offer", name: "Free pilot", price: "0", priceCurrency: "INR", description: "The first 14 days for your café, free" },
    { "@type": "Offer", name: "Monthly plan", price: COMPANY.price.replace(/\D/g, ""), priceCurrency: "INR", description: "Per café, per month, after the 14-day free trial" },
  ],
};

const GUIDES = [...GUIDES_A, ...GUIDES_B].map((g) => ({
  ...g,
  path: `/guides/${g.slug}`,
  type: "guide",
  eyebrow: "Guide",
  date: g.date || PUBLISHED,
  updated: g.updated || g.date || PUBLISHED,
  crumbs: [["Home", "/"], ["Guides", "/guides"], [g.h1, `/guides/${g.slug}`]],
}));

const GUIDES_INDEX = {
  path: "/guides",
  title: "Guides for Café Owners: QR Menus, UPI & Ordering | CornerQR",
  description: "Practical guides for Indian café owners: making a QR code menu, printing table QR codes, UPI payments, menu costs and choosing a QR ordering system.",
  h1: "Guides for café owners",
  eyebrow: "Guides",
  lede: "Practical, plain-language guides on QR menus, ordering and payments for cafés in India. Written by the CornerQR team, useful whichever system you choose.",
  og: "guides",
  crumbs: [["Home", "/"], ["Guides", "/guides"]],
};

const CITY_PAGES = CITIES.map((c) => ({
  ...c,
  type: "city",
  eyebrow: `QR menu · ${c.city}`,
  crumbs: [["Home", "/"], ["QR code menu", "/qr-code-menu"], [c.city, c.path]],
  blocks: [...c.blocks, { cta: { title: `Start a free pilot at your ${c.city} café`, text: "Send a photo of your menu on WhatsApp. We set it up and send you a demo link to scan within a day." } }],
}));

// Every page in one list: path, meta and the body element.
function allPages() {
  const pages = [];
  for (const p of LANDING) pages.push({ ...p, type: p.pricing ? "pricing" : "landing", body: <Body page={p} /> });
  for (const p of CITY_PAGES) pages.push({ ...p, body: <Body page={p} /> });
  pages.push({ ...GUIDES_INDEX, type: "guides", body: <GuidesIndex page={GUIDES_INDEX} /> });
  for (const g of GUIDES) pages.push({ ...g, byline: `By the CornerQR team · ${longDate(g.date)}`, body: <Body page={{ ...g, byline: `By the CornerQR team · ${longDate(g.date)}` }} /> });
  pages.push({ ...TOOL, type: "tool", body: <ToolPage page={TOOL} />, script: "tool" });
  pages.push({ ...VIEWER, type: "viewer", body: <Viewer />, script: "tool" });
  return pages;
}

function longDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`;
}

function Body({ page }) {
  return (
    <Page page={page}>
      <Blocks blocks={page.blocks} lang={page.lang} />
      {page.faq && <Faq items={page.faq} lang={page.lang} />}
      <Related links={page.related} lang={page.lang} />
    </Page>
  );
}

function GuidesIndex({ page }) {
  return (
    <Page page={page}>
      <ul className="seo-guidelist">
        {GUIDES.map((g) => (
          <li key={g.path}>
            <a href={g.path} className="cq-h">{g.h1}</a>
            <p>{g.description}</p>
            <p className="seo-byline">{longDate(g.date)}</p>
          </li>
        ))}
      </ul>
      <Related links={[["QR code menu for cafés", "/qr-code-menu"], ["Free QR menu generator", "/free-qr-menu-generator"], ["Pricing", "/pricing"]]} />
    </Page>
  );
}

// The generator's form is in the HTML, so the page is complete before the script arrives; the script
// (src/seo/tool.js) wires it up and draws the preview and QR codes.
function ToolPage({ page }) {
  return (
    <Page page={page}>
      <section className="seo-tool" id="qr-tool" aria-label="Make your QR menu">
        <div className="seo-toolgrid">
          <form className="seo-toolform" id="qr-form" autoComplete="off">
            <label className="seo-field">
              <span>Café name</span>
              <input name="name" type="text" maxLength={60} placeholder="e.g. Chai Corner" required />
            </label>
            <label className="seo-field">
              <span>Menu: one item per line, price at the end</span>
              <textarea name="menu" rows={12} maxLength={4000} spellCheck={false} placeholder={"Hot drinks:\nMasala Chai 30\nFilter Coffee 50\n\nSnacks:\nSamosa (2 pcs) 40\nVeg Sandwich 90"} required />
            </label>
            <label className="seo-field seo-field-inline">
              <span>Table cards to print</span>
              <input name="tables" type="number" min={1} max={40} defaultValue={6} inputMode="numeric" />
            </label>
            <p className="seo-tool-status" id="qr-status" role="status" aria-live="polite" />
            <div className="seo-cta-row">
              <button type="button" className="cq-btn cq-btn-accent" data-print="menu" disabled>Print A4 menu</button>
              <button type="button" className="cq-btn cq-btn-dark" data-print="cards" disabled>Print table QR cards</button>
            </div>
            <p className="seo-fine">In the print window choose “Save as PDF” to keep a file.</p>
          </form>
          <div className="seo-toolpreview" aria-live="polite">
            <p className="cq-eyebrow cq-accent">Preview</p>
            <div id="qr-preview" className="seo-preview-empty">Your QR code and menu appear here as you type.</div>
          </div>
        </div>
        <noscript><p className="seo-note">The generator needs JavaScript to draw the QR code. Everything else on this page works without it.</p></noscript>
        <div id="qr-print" className="seo-print" aria-hidden="true" />
      </section>
      <aside className="seo-upsell">
        <p className="seo-cta-title cq-h">Want ordering and UPI too? Try CornerQR</p>
        <p>Guests order and pay from the table, orders land on your kitchen screen, and you change prices without reprinting a single code. Free for the first 14 days.</p>
        <div className="seo-cta-row">
          <a className="cq-btn cq-btn-accent" href="/qr-ordering-system">See how CornerQR works</a>
          <a className="cq-btn cq-btn-light seo-btn-line" href="/pricing">Pricing</a>
        </div>
      </aside>
      <Blocks blocks={page.after} />
      <Faq items={page.faq} />
      <Related links={[["QR code menu for cafés", "/qr-code-menu"], ["How to make a QR code menu", "/guides/how-to-make-a-qr-code-menu"], ["QR menu vs paper menu costs", "/guides/qr-menu-vs-paper-menu-cost"]]} />
    </Page>
  );
}

function Viewer() {
  return (
    <div className="cqhome seo seo-viewer">
      <main className="seo-viewmain" id="qr-view">
        <p className="seo-viewloading">Opening the menu…</p>
        <noscript><p>This menu needs JavaScript to open.</p></noscript>
      </main>
      <footer className="seo-viewfoot">
        <p>Made with the <a href="/free-qr-menu-generator">free QR menu generator</a> by CornerQR.</p>
        <p><a href="/qr-ordering-system">Want guests to order and pay from this menu? Try CornerQR</a></p>
      </footer>
    </div>
  );
}

// ---- head ----

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ldJson = (data) => JSON.stringify(data).replace(/</g, "\\u003c");

function structuredData(page, url, ogImage) {
  const graph = [ORGANIZATION, WEBSITE];
  const lang = page.lang === "hi" ? "hi-IN" : "en-IN";
  if (page.crumbs) {
    graph.push({
      "@type": "BreadcrumbList",
      "@id": `${url}#breadcrumb`,
      itemListElement: page.crumbs.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${path === "/" ? "/" : path}` })),
    });
  }
  graph.push({
    "@type": page.type === "guides" ? "CollectionPage" : "WebPage",
    "@id": `${url}#webpage`,
    url,
    name: page.title,
    description: page.description,
    inLanguage: lang,
    isPartOf: { "@id": SITE_ID },
    primaryImageOfPage: { "@type": "ImageObject", url: ogImage },
    ...(page.crumbs ? { breadcrumb: { "@id": `${url}#breadcrumb` } } : {}),
  });
  if (page.type === "guide") {
    graph.push({
      "@type": "Article",
      "@id": `${url}#article`,
      headline: page.h1,
      description: page.description,
      image: [ogImage],
      datePublished: page.date,
      dateModified: page.updated,
      inLanguage: lang,
      author: { "@type": "Organization", name: "CornerQR team", url: `${SITE}/about` },
      publisher: { "@id": ORG_ID },
      mainEntityOfPage: { "@id": `${url}#webpage` },
    });
  }
  if (page.type === "pricing" || page.type === "landing") graph.push(SOFTWARE);
  if (page.faq) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      inLanguage: lang,
      mainEntity: page.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*/g, "") } })),
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

export function pageHead(page, { css, preloads = [], scripts = [] }) {
  const url = `${SITE}${page.path}`;
  const ogImage = `${SITE}/og/${page.og || "default"}.jpg`;
  const lines = [
    `<meta charset="utf-8" />`,
    `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />`,
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta name="robots" content="${page.noindex ? "noindex,follow" : "index,follow,max-image-preview:large"}" />`,
  ];
  if (page.hreflang) {
    for (const [lang, path] of page.hreflang) lines.push(`<link rel="alternate" hreflang="${lang}" href="${SITE}${path}" />`);
  }
  if (!page.noindex) {
    lines.push(
      `<meta property="og:title" content="${esc(page.title)}" />`,
      `<meta property="og:description" content="${esc(page.description)}" />`,
      `<meta property="og:type" content="${page.type === "guide" ? "article" : "website"}" />`,
      `<meta property="og:url" content="${url}" />`,
      `<meta property="og:site_name" content="CornerQR" />`,
      `<meta property="og:locale" content="${page.lang === "hi" ? "hi_IN" : "en_IN"}" />`,
      `<meta property="og:image" content="${ogImage}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:alt" content="${esc(page.h1)}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`
    );
    if (page.type === "guide") lines.push(`<meta property="article:published_time" content="${page.date}" />`, `<meta property="article:modified_time" content="${page.updated}" />`);
  }
  lines.push(
    `<meta name="theme-color" content="#241814" />`,
    `<meta name="color-scheme" content="light" />`,
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml" />`,
    `<link rel="icon" href="/favicon.ico" sizes="48x48" />`,
    `<link rel="apple-touch-icon" href="/apple-touch-icon.png" />`,
    `<link rel="preload" href="/fonts/fraunces-latin.woff2" as="font" type="font/woff2" crossorigin />`,
    `<link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin />`,
    ...preloads.map((src) => `<link rel="preload" href="${src}" as="image" fetchpriority="high" />`),
    ...css.map((file) => `<link rel="stylesheet" href="/${file}" />`),
    ...scripts.map((file) => `<script type="module" src="/${file}"></script>`)
  );
  if (!page.noindex) lines.push(`<script type="application/ld+json">${ldJson(structuredData(page, url, ogImage))}</script>`);
  return lines.join("\n    ");
}

// Pages with hreflang pairs: the Hindi QR menu page and its English original point at each other.
function withAlternates(pages) {
  const byPath = new Map(pages.map((p) => [p.path, p]));
  for (const p of pages) {
    if (!p.alternate) continue;
    const other = byPath.get(p.alternate);
    const pair = [["en-IN", other.path], ["hi-IN", p.path], ["x-default", other.path]];
    p.hreflang = pair;
    other.hreflang = pair;
  }
  return pages;
}

// The page's first image, preloaded so it isn't discovered late (it is often the largest paint).
function firstImage(page) {
  const block = (page.blocks || []).find((b) => b.img);
  return block && block.eager ? IMAGES[block.img] : null;
}

export function seoPages() {
  return withAlternates(allPages()).map((page) => {
    const markup = renderToStaticMarkup(<MemoryRouter initialEntries={[page.path]}>{page.body}</MemoryRouter>);
    const first = firstImage(page);
    return {
      path: page.path,
      lang: page.lang === "hi" ? "hi" : "en",
      noindex: Boolean(page.noindex),
      script: page.script || null,
      firstImage: first ? first.src : null,
      lastmod: page.updated || PUBLISHED,
      images: (page.blocks || []).filter((b) => b.img).map((b) => IMAGES[b.img]),
      head: (assets) => pageHead(page, { ...assets, preloads: first ? [first.src] : [] }),
      markup,
      title: page.title,
      description: page.description,
      h1: page.h1,
      eyebrow: page.eyebrow || "",
      og: page.noindex ? null : page.og || "default",
    };
  });
}
