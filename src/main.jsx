import React, { Suspense, lazy } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import "./styles.css";

import { STARTUP_MESSAGE, subscribeStartupStatus } from "./lib/api.js";
import { MotionRoot } from "./lib/motionRoot.jsx";
import Landing from "./pages/Landing.jsx";
import Menu from "./pages/Menu.jsx";
import OrderStatus from "./pages/OrderStatus.jsx";
import Legal from "./pages/Legal.jsx";

// The staff screens (and the QR-code library only they use) load when they are opened, so a guest on a
// slow phone connection downloads just the menu, cart and tracking code.
// The CornerQR homepage (and its stylesheet) is for the bare domain only, so it loads the same way.
const Home = lazy(() => import("./pages/Home.jsx"));
// CornerQR's own pages (about, contact, terms, privacy, refunds), loaded only when visited.
const InfoPage = lazy(() => import("./pages/Info.jsx").then((m) => ({ default: m.InfoPage })));
const ContactPage = lazy(() => import("./pages/Info.jsx").then((m) => ({ default: m.ContactPage })));
const Admin = lazy(() => import("./pages/Admin.jsx"));
const Operator = lazy(() => import("./pages/Operator.jsx"));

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
// `PrerenderedHome` is the homepage module, already loaded, when the bare domain was served as static HTML
// (scripts/prerender.mjs): the "/" route then renders it directly so React can take over that markup.
function App({ home: PrerenderedHome = null }) {
  return (
  <React.StrictMode>
    <BrowserRouter>
      <MotionRoot>
      <StartupNotice />
      <RouteFade />
      <Routes>
        <Route
          path="/"
          element={
            PrerenderedHome ? (
              <PrerenderedHome />
            ) : (
              <StaffScreen>
                <Home />
              </StaffScreen>
            )
          }
        />
        {["about", "terms", "privacy", "refund-policy"].map((page) => (
          <Route
            key={page}
            path={`/${page}`}
            element={
              <StaffScreen>
                <InfoPage page={page} />
              </StaffScreen>
            }
          />
        ))}
        <Route
          path="/contact"
          element={
            <StaffScreen>
              <ContactPage />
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

        <Route path="/c/:slug" element={<Landing />} />
        {/* A ?table=N link opens the same menu; without a table the page asks for one. */}
        <Route path="/c/:slug/menu" element={<Menu />} />
        <Route path="/c/:slug/t/:tableId" element={<Menu />} />
        <Route path="/c/:slug/t/:tableId/order/:orderId" element={<OrderStatus />} />
        {/* Counter-service orders have no table, so they get their own order URL. */}
        <Route path="/c/:slug/order/:orderId" element={<OrderStatus />} />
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
        <Route path="/c/:slug/:legal" element={<Legal />} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </MotionRoot>
    </BrowserRouter>
  </React.StrictMode>
  );
}

// The bare domain arrives with the homepage already rendered in #root: load that page, then hydrate the
// existing markup instead of replacing it. Every other page starts from the empty shell as before.
const rootElement = document.getElementById("root");
if (window.location.pathname === "/" && rootElement.firstElementChild) {
  import("./pages/Home.jsx").then(({ default: HomePage }) => hydrateRoot(rootElement, <App home={HomePage} />));
} else {
  createRoot(rootElement).render(<App />);
}
