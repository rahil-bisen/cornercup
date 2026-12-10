// Which paths outside /api/ the app answers. Anything else gets a real 404, not the app's page with a
// 200: search engines and link checkers then see a missing page as missing, and a mistyped address
// shows a clear "Page not found" instead of a blank app.
//
// Keep this in step with the routes in src/main.jsx. A café slug is lowercase letters, digits and
// hyphens (see slugify in worker/db.js); a table is its number; an order id is the random code.

export const SLUG = "[a-z0-9-]{1,60}";
const LEGAL_PAGES = ["about", "contact", "pricing", "terms", "privacy", "refund"];

const APP_PATHS = [
  /^\/$/,
  // CornerQR's own pages, linked from the homepage footer (src/pages/Info.jsx).
  /^\/(about|contact|terms|privacy|refund-policy)\/?$/,
  /^\/operator\/?$/,
  // The owner sign-in finder: asks for the café link, then opens /c/<slug>/owner.
  /^\/owner\/?$/,
  new RegExp(`^/c/${SLUG}/?$`),
  new RegExp(`^/c/${SLUG}/menu/?$`),
  new RegExp(`^/c/${SLUG}/t/[0-9]{1,6}/?$`),
  new RegExp(`^/c/${SLUG}/t/[0-9]{1,6}/order/[A-Za-z0-9]{4,32}/?$`),
  new RegExp(`^/c/${SLUG}/order/[A-Za-z0-9]{4,32}/?$`),
  new RegExp(`^/c/${SLUG}/(owner|admin)/?$`),
  new RegExp(`^/c/${SLUG}/(${LEGAL_PAGES.join("|")})/?$`),
];

// Files the build ships: Vite's hashed bundles, the fonts, and the files in public/.
const STATIC_PATHS = [
  /^\/assets\/[A-Za-z0-9._-]+$/,
  /^\/fonts\/[A-Za-z0-9._-]+$/,
  /^\/(favicon\.svg|favicon\.ico|apple-touch-icon\.png|og\.png|robots\.txt|sitemap\.xml|not-found\.css|intro-gate\.js)$/,
  // Product screenshots and each page's share image (public/img, public/og), plus one plain subfolder
  // such as public/img/cup (the home page's scroll story). The folder name has no dots, so no "..".
  /^\/(img|og)\/([a-z0-9-]+\/)?[A-Za-z0-9._-]+\.(webp|jpg|png)$/,
];

export function isAppPath(pathname) {
  return APP_PATHS.some((pattern) => pattern.test(pathname));
}

export function isStaticPath(pathname) {
  return STATIC_PATHS.some((pattern) => pattern.test(pathname));
}

// A small page with no script. Its few styles are a static file (the CSP allows only same-site
// stylesheets), so nothing here needs the app bundle.
export function notFoundResponse() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page not found · CornerQR</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/not-found.css">
</head>
<body>
<main>
  <span aria-hidden="true">☕</span>
  <h1>Page not found</h1>
  <p>There's nothing at this address. If you are at a café, scan the QR code on your table or at the counter to order.</p>
  <nav aria-label="CornerQR pages">
    <a href="/">CornerQR home</a>
    <a href="/qr-code-menu">QR code menu</a>
    <a href="/pricing">Pricing</a>
    <a href="/guides">Guides</a>
  </nav>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
