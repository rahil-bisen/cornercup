// Share images (Open Graph cards): public/og.png for the home page and public/og/<name>.jpg for each
// marketing page, all 1200x630. Run after `npm run build` (it reads the pages from dist-ssr):
//   node scripts/make-og.mjs
// The dark cards take each page's eyebrow and h1 from seoPages(), so a text change only needs a rerun.
//
// shortcut: uses sharp from node_modules (installed by wrangler, not listed in package.json) and the
// Windows fonts Georgia, Segoe UI and Nirmala UI; on another OS install those fonts or change FONTS.
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sharp = createRequire(import.meta.url)("sharp");
const ssr = await import(pathToFileURL(path.join(root, "dist-ssr", "entry-server.js")).href);

const W = 1200, H = 630;
const INK = "#211612", CREAM = "#fbf3e8", ACCENT = "#c2410c", AMBER = "#e7a24a", SOFT = "#5a4435";
const FONTS = { display: "Georgia", body: "Segoe UI", hindi: "Nirmala UI" };
const BADGE = { en: "14 days free", hi: "पहले 14 दिन मुफ़्त" };
// The fallback card, for pages without their own (src/seo/render.jsx: page.og || "default").
const DEFAULT = { og: "default", eyebrow: "CornerQR", h1: "QR code menu, ordering and UPI payments for cafés", lang: "en" };

// The logo from public/favicon.svg, placed at (x, y) and scaled to `size` px.
const favicon = readFileSync(path.join(root, "public", "favicon.svg"), "utf8");
const logoInner = favicon.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
const logo = (x, y, size, ring) =>
  `<g transform="translate(${x},${y}) scale(${size / 100})">${logoInner}` +
  (ring ? `<rect x="1" y="1" width="98" height="98" rx="25" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="2"/>` : "") +
  `</g>`;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const hasDevanagari = (s) => /[ऀ-ॿ]/.test(s);

// Pango text rendered to a transparent image, wrapped to `width`. Size is in px (dpi 72).
async function text(str, { font, weight = "", size, color, width, spacing = 0, tracking = 0, align = "left" }) {
  const markup = `<span foreground="${color}"${tracking ? ` letter_spacing="${Math.round(tracking * 1024)}"` : ""}>${esc(str)}</span>`;
  const { data, info } = await sharp({
    text: { text: markup, font: `${font} ${weight} ${size}`.replace(/\s+/g, " "), dpi: 72, rgba: true, width, spacing, align, wrap: "word" },
  }).png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

async function darkCard({ eyebrow, h1, lang }) {
  const hi = lang === "hi" || hasDevanagari(h1);
  const titleFont = hasDevanagari(h1) ? FONTS.hindi : FONTS.display;
  const eyebrowFont = hasDevanagari(eyebrow) ? FONTS.hindi : FONTS.body;
  const badgeText = hi ? BADGE.hi : BADGE.en;
  const badge = await text(badgeText, { font: hi ? FONTS.hindi : FONTS.body, weight: "Semibold", size: 27, color: "#ffffff" });
  const pillW = badge.width + 56, pillH = 58, pillX = W - 80 - pillW, pillY = 500;
  const bg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>
      <radialGradient id="glow" cx="1000" cy="110" r="620" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#8f3512"/><stop offset=".45" stop-color="#4a2014" stop-opacity=".7"/><stop offset="1" stop-color="${INK}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="warm" cx="0" cy="640" r="420" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#6b4a26" stop-opacity=".85"/><stop offset="1" stop-color="${INK}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="${INK}"/><rect width="${W}" height="${H}" fill="url(#glow)"/><rect width="${W}" height="${H}" fill="url(#warm)"/>
    ${logo(80, 74, 52, true)}
    <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${pillH / 2}" fill="${ACCENT}"/>
  </svg>`;
  const word = await text("CornerQR", { font: FONTS.display, weight: "Bold", size: 38, color: CREAM });
  const eb = await text(eyebrow.toUpperCase(), { font: eyebrowFont, weight: "Semibold", size: 22, color: AMBER, tracking: hasDevanagari(eyebrow) ? 0 : 3 });
  const title = await text(h1, { font: titleFont, weight: "Bold", size: hasDevanagari(h1) ? 64 : 66, color: CREAM, width: 1040, spacing: hasDevanagari(h1) ? 2 : 0 });
  const url = await text("cornerqr.in", { font: FONTS.body, size: 25, color: "#eadccb" });
  // eyebrow and title sit together, centred in the space between the header and the footer
  const gap = 22, block = eb.height + gap + title.height, top = Math.round(314 - block / 2);
  return sharp(Buffer.from(bg))
    .composite([
      { ...word, top: Math.round(100 - word.height / 2), left: 150 },
      { ...eb, top, left: 80 },
      { ...title, top: top + eb.height + gap, left: 78 },
      { ...url, top: Math.round(pillY + pillH / 2 - url.height / 2), left: 80 },
      { ...badge, top: Math.round(pillY + pillH / 2 - badge.height / 2), left: Math.round(pillX + (pillW - badge.width) / 2) },
    ].map(({ width, height, ...layer }) => layer))
    .jpeg({ quality: 86, mozjpeg: true });
}

async function homeCard() {
  const bg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" fill="${CREAM}"/><circle cx="1120" cy="80" r="300" fill="#f6e3d4"/>
    ${logo(120, 160, 170, false)}
  </svg>`;
  const word = await text("CornerQR", { font: FONTS.display, weight: "Bold", size: 100, color: INK });
  const tag = await text("Scan. Order. Pay.", { font: FONTS.display, weight: "Bold", size: 84, color: ACCENT });
  const sub = await text("QR code ordering for cafés in India · cornerqr.in", { font: FONTS.body, size: 31, color: SOFT });
  return sharp(Buffer.from(bg))
    .composite([
      { ...word, top: Math.round(245 - word.height / 2), left: 330 },
      { ...tag, top: 392, left: 116 },
      { ...sub, top: 505, left: 118 },
    ].map(({ width, height, ...layer }) => layer))
    .png({ compressionLevel: 9 });
}

const outDir = path.join(root, "public", "og");
mkdirSync(outDir, { recursive: true });
const cards = new Map([[DEFAULT.og, DEFAULT]]);
for (const page of ssr.seoPages()) if (page.og && !cards.has(page.og)) cards.set(page.og, page);
for (const [name, page] of cards) {
  await (await darkCard(page)).toFile(path.join(outDir, `${name}.jpg`));
  console.log(`og/${name}.jpg  ${page.eyebrow} · ${page.h1}`);
}
await (await homeCard()).toFile(path.join(root, "public", "og.png"));
console.log("og.png");
