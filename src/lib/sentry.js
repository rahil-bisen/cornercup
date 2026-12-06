// Sentry for the browser: errors only (no tracing, no replay), with every report scrubbed of guest
// details first (src/lib/scrub.js). Loaded by main.jsx only when VITE_SENTRY_DSN is set at build time.
// Named imports only: passing the whole namespace around would keep replay, tracing and feedback in the bundle.
import { breadcrumbsIntegration, captureException, init } from "@sentry/react";
import { setMonitor } from "./monitor.js";
import { scrubBreadcrumb, scrubEvent } from "./scrub.js";

export function start() {
  init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    release: __SENTRY_RELEASE__,
    tracesSampleRate: 0,
    sendDefaultPii: false,
    // Console lines can carry order details, so they never become breadcrumbs.
    integrations: [breadcrumbsIntegration({ console: false })],
    // A café's flaky Wi-Fi is not our bug.
    ignoreErrors: ["ResizeObserver loop", "Failed to fetch", "Load failed", "NetworkError", "AbortError"],
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => (crumb.category === "console" ? null : scrubBreadcrumb(crumb)),
  });
  setMonitor({ captureException });
}
