// What an error report may carry: no guest details, no tokens, no request headers or bodies. Shared by
// the browser (src/lib/monitor.js) and the Worker (worker/index.js), and tested in tests/sentry.scrub.test.mjs.

// Keys dropped wherever they appear in a report's extra data or contexts.
// Cloudflare's request data adds where the guest is (city, postal code, coordinates, IP): dropped too.
const PRIVATE_KEY = /phone|mobile|location|latitude|longitude|city|postal|^ip$|ip_?address|connecting_?ip|token|password|secret|cookie|authorization|^codes?$|recovery_?codes?|otp/i;

// A path with its ids taken out: route words and café slugs (lowercase words) stay, anything else
// (order ids such as "K7Q2XM", item and table numbers, tokens) becomes ":id". No query, no hash.
export function scrubPath(value) {
  if (typeof value !== "string" || !value) return value;
  let path = value;
  try {
    path = new URL(value, "http://x").pathname;
  } catch {
    path = value.split(/[?#]/)[0];
  }
  return path
    .split("/")
    .map((segment) => (segment === "" || (/^[a-z][a-z-]*$/.test(segment) && segment.length <= 40) ? segment : ":id"))
    .join("/");
}

// The full URL without its query string or hash (the order pages keep their track token in "#t=").
export function scrubUrl(value) {
  if (typeof value !== "string" || !value) return value;
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value.split(/[?#]/)[0];
  }
}

function dropPrivate(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 6) return value;
  if (Array.isArray(value)) return value.map((item) => dropPrivate(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (PRIVATE_KEY.test(key)) continue;
    out[key] = dropPrivate(item, depth + 1);
  }
  return out;
}

// beforeSend for both SDKs. `path` turns the URL into a path with ids replaced (the Worker); otherwise
// the URL keeps its path and loses only the query and hash (the browser, where the path is the page).
export function scrubEvent(event, { path = false } = {}) {
  if (!event) return event;
  const clean = path ? (url) => scrubPath(url) : scrubUrl;
  if (event.request) {
    event.request = event.request.url ? { url: clean(event.request.url), method: event.request.method } : {};
  }
  if (event.user) delete event.user;
  // The Worker names each event after its request ("GET /api/cafes/x/orders/K7Q2XM"): ids out.
  if (path && typeof event.transaction === "string") event.transaction = event.transaction.replace(/\/\S*/, (p) => scrubPath(p));
  if (event.extra) event.extra = dropPrivate(event.extra);
  if (event.contexts) event.contexts = dropPrivate(event.contexts);
  if (Array.isArray(event.breadcrumbs)) {
    event.breadcrumbs = event.breadcrumbs.map((crumb) => scrubBreadcrumb(crumb, clean));
  }
  return event;
}

function scrubBreadcrumb(crumb, clean = scrubUrl) {
  if (!crumb || !crumb.data) return crumb;
  const data = { ...crumb.data };
  for (const key of ["url", "from", "to"]) if (typeof data[key] === "string") data[key] = clean(data[key]);
  // Requests keep only where they went and how they ended: never a body or headers.
  if (crumb.type === "http" || crumb.category === "fetch" || crumb.category === "xhr") {
    return { ...crumb, data: { method: data.method, url: data.url, status_code: data.status_code } };
  }
  return { ...crumb, data: dropPrivate(data) };
}

export { scrubBreadcrumb };
