import React, { Suspense, lazy } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import "./styles.css";

import { STARTUP_MESSAGE, subscribeStartupStatus } from "./lib/api.js";
import { report } from "./lib/monitor.js";
import { MotionRoot } from "./lib/motionRoot.jsx";
import { isLite } from "./lib/lite.js";
import Menu from "./pages/Menu.jsx";
import { prefetchGuestData } from "./lib/menuData.js";

// Before anything renders, so CSS can switch weak phones to the still version (src/lib/lite.js).
if (isLite()) document.documentElement.classList.add("lite");

// The staff screens (and the QR-code library only they use) load when they are opened, so a guest on a
// slow phone connection downloads just the menu, cart and tracking code.
// The CornerQR homepage (and its stylesheet) is for the bare domain only, so it loads the same way.
const Home = lazy(() => import("./pages/Home.jsx"));
// CornerQR's own pages (about, contact, terms, privacy, refunds), loaded only when visited.
const InfoPage = lazy(() => import("./pages/Info.jsx").then((m) => ({ default: m.InfoPage })));
const ContactPage = lazy(() => import("./pages/Info.jsx").then((m) => ({ default: m.ContactPage })));
const OwnerLoginPage = lazy(() => import("./pages/Info.jsx").then((m) => ({ default: m.OwnerLoginPage })));
const Admin = lazy(() => import("./pages/Admin.jsx"));
const Operator = lazy(() => import("./pages/Operator.jsx"));
// Guest pages other than the menu: the order page is prefetched once the cart has an item or an order
// is open (src/pages/Menu.jsx), so placing an order never waits on it.
const OrderStatus = lazy(() => import("./pages/OrderStatus.jsx"));
const Landing = lazy(() => import("./pages/Landing.jsx"));
const Legal = lazy(() => import("./pages/Legal.jsx"));

// Guest pages draw nothing while their chunk arrives (usually already prefetched), so no "Loading…" flashes.
const Guest = ({ children }) => <Suspense fallback={null}>{children}</Suspense>;

function StaffScreen({ children }) {
  return (
    <Suspense
      fallback={
        <main className="page-narrow" aria-busy="true">
          <p className="muted center">Loading…</p>
        </main>
      }
    >
      {children}
    </Suspense>
  );
}

function StartupNotice() {
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => subscribeStartupStatus(setVisible), []);

  if (!visible) return null;
  return (
    <div className="startup-notice" role="status" aria-live="polite">
      {STARTUP_MESSAGE}
    </div>
  );
}

// A crash anywhere below shows a way out instead of a blank page, and is reported (src/lib/monitor.js).
class ErrorBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    report(error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page-narrow">
        <div className="state-card">
          <h2>Something went wrong</h2>
          <p className="muted">Reload the page to carry on. Your order, if you placed one, is safe.</p>
          <button type="button" className="btn primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </main>
    );
  }
}

// Moving to another page fades the new one in over 150ms. It animates #root itself with the Web
// Animations API, so no wrapper element changes the markup the prerendered homepage hydrates, and the
// first page of a visit shows at once.
function RouteFade() {
  const { pathname } = useLocation();
  const shown = React.useRef(pathname);
  React.useLayoutEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    rootElement.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "ease-out" });
  }, [pathname]);
  return null;
}

// One deployment serves every café: everything a guest or an owner can touch lives under /c/:slug,
// and the only deployment-wide screen is the operator console that creates them.
// `prerendered` is the page already in the HTML (scripts/prerender.mjs renders the homepage and the
// company pages): its route renders that element directly, with no loading fallback, so React can take
// over the existing markup instead of replacing it.
function App({ prerendered = null }) {
  const pre = (path, element) => (prerendered && prerendered.path === path ? prerendered.element : element);
  return (
  <React.StrictMode>
    <ErrorBoundary>
    <BrowserRouter>
      <MotionRoot>
      <StartupNotice />
      <RouteFade />
      <Routes>
        <Route
          path="/"
          element={pre(
            "/",
            <StaffScreen>
              <Home />
            </StaffScreen>
          )}
        />
        {["about", "terms", "privacy", "refund-policy"].map((page) => (
          <Route
            key={page}
            path={`/${page}`}
            element={pre(
              `/${page}`,
              <StaffScreen>
                <InfoPage page={page} />
              </StaffScreen>
            )}
          />
        ))}
        <Route
          path="/contact"
          element={pre(
            "/contact",
            <StaffScreen>
              <ContactPage />
            </StaffScreen>
          )}
        />
        <Route
          path="/owner"
          element={
            <StaffScreen>
              <OwnerLoginPage />
            </StaffScreen>
          }
        />
        <Route
          path="/operator"
          element={
            <StaffScreen>
              <Operator />
            </StaffScreen>
          }
        />

        <Route path="/c/:slug" element={<Guest><Landing /></Guest>} />
        {/* A ?table=N link opens the same menu; without a table the page asks for one. */}
        <Route path="/c/:slug/menu" element={<Menu />} />
        <Route path="/c/:slug/t/:tableId" element={<Menu />} />
        <Route path="/c/:slug/t/:tableId/order/:orderId" element={<Guest><OrderStatus /></Guest>} />
        {/* Counter-service orders have no table, so they get their own order URL. */}
        <Route path="/c/:slug/order/:orderId" element={<Guest><OrderStatus /></Guest>} />
        <Route
          path="/c/:slug/owner"
          element={
            <StaffScreen>
              <Admin />
            </StaffScreen>
          }
        />
        <Route
          path="/c/:slug/admin"
          element={
            <StaffScreen>
              <Admin />
            </StaffScreen>
          }
        />
        <Route path="/c/:slug/:legal" element={<Guest><Legal /></Guest>} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </MotionRoot>
    </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
  );
}

// Pages that arrive already rendered in #root (the homepage and the company pages): load that page's
// module, then hydrate the existing markup instead of replacing it. Every other page starts from the
// empty shell as before.
const PRERENDERED = {
  "/": () => import("./pages/Home.jsx").then((m) => <m.default />),
  "/about": () => import("./pages/Info.jsx").then((m) => <m.InfoPage page="about" />),
  "/terms": () => import("./pages/Info.jsx").then((m) => <m.InfoPage page="terms" />),
  "/privacy": () => import("./pages/Info.jsx").then((m) => <m.InfoPage page="privacy" />),
  "/refund-policy": () => import("./pages/Info.jsx").then((m) => <m.InfoPage page="refund-policy" />),
  "/contact": () => import("./pages/Info.jsx").then((m) => <m.ContactPage />),
};
// Error reporting, only in a build that has a DSN; without one this line and the Sentry chunk are dropped.
// Error reporting (34 KB) waits until the page has loaded and the phone is idle, so it never competes
// with the menu for a slow connection or CPU. shortcut: errors in the first seconds aren't reported.
if (import.meta.env.VITE_SENTRY_DSN) {
  const startSentry = () => import("./lib/sentry.js").then((m) => m.start()).catch(() => {});
  const idle = () => (window.requestIdleCallback ? requestIdleCallback(startSentry, { timeout: 4000 }) : setTimeout(startSentry, 1500));
  if (document.readyState === "complete") idle();
  else window.addEventListener("load", idle, { once: true });
}

const rootElement = document.getElementById("root");
const path = window.location.pathname;
// A table QR: ask for the café's settings and its menu together, before React has even rendered.
prefetchGuestData(path, window.location.search);
if (PRERENDERED[path] && rootElement.firstElementChild) {
  PRERENDERED[path]().then((element) => hydrateRoot(rootElement, <App prerendered={{ path, element }} />));
} else {
  createRoot(rootElement).render(<App />);
}
