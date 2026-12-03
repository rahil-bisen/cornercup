// CornerQR's public pages that are built to static HTML (scripts/prerender.mjs writes dist/p<path>.html).
// The Worker serves each one at its clean address; the build fails if this list and the rendered pages
// ever disagree, so a page can't ship without a route or a route without a page.

// Marketing, guides and the free tool: static HTML, no app script (the tool loads its own small chunk).
export const SEO_PATHS = [
  "/qr-code-menu",
  "/digital-menu",
  "/qr-ordering-system",
  "/cafe-menu-qr",
  "/kitchen-display",
  "/pricing",
  "/hi/qr-code-menu",
  "/qr-menu/pune",
  "/qr-menu/mumbai",
  "/qr-menu/bangalore",
  "/qr-menu/delhi",
  "/qr-menu/nagpur",
  "/free-qr-menu-generator",
  "/m",
  "/guides",
  "/guides/how-to-make-a-qr-code-menu",
  "/guides/qr-menu-vs-paper-menu-cost",
  "/guides/upi-payments-for-restaurants",
  "/guides/increase-cafe-orders-digital-menu",
  "/guides/table-qr-code-setup",
  "/guides/best-qr-menu-systems-india",
];

// The company pages: prerendered too, but they are app pages, so they carry the app script and hydrate.
export const INFO_PATHS = ["/about", "/contact", "/terms", "/privacy", "/refund-policy"];

const PRERENDERED = new Set([...SEO_PATHS, ...INFO_PATHS]);

export function isPrerenderedPath(pathname) {
  return PRERENDERED.has(pathname);
}
