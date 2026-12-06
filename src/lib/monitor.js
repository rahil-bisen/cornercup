// Error reporting. Sentry itself loads only when the build has VITE_SENTRY_DSN (src/lib/sentry.js, from
// main.jsx), so a build without it ships none of it; until then, and in tests, report() does nothing.
let sentry = null;

export function setMonitor(client) {
  sentry = client;
}

export function report(error, tags) {
  if (sentry) sentry.captureException(error, tags ? { tags } : undefined);
}
