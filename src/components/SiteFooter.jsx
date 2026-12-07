import { Link } from "react-router-dom";
import { cafePath } from "../lib/api.js";
import { useSiteConfig } from "../lib/config.js";

const LINKS = [
  ["/about", "About us"],
  ["/contact", "Contact us"],
  ["/pricing", "Pricing"],
  ["/terms", "Terms"],
  ["/privacy", "Privacy"],
  ["/refund", "Refunds"],
];

// Also shown at the end of the guest menu (src/pages/Menu.jsx).
export function PoweredBy() {
  return (
    <p className="powered-by">
      <a href="https://cornerqr.in/?ref=menu-footer" target="_blank" rel="noopener">
        <svg width="16" height="16" viewBox="0 0 100 100" fill="none" aria-hidden="true"><rect width="100" height="100" rx="26" fill="#1c1210"/><path d="M24 30c-4 3.5 4 6 0 10M35 24c-4 3.5 4 6 0 10" stroke="#ffffff" strokeWidth="4.4" strokeLinecap="round" fill="none"/><g transform="translate(6,17) scale(.82)"><path d="M45 46A16 16 0 1 0 45 66" stroke="#f9f1e6" strokeWidth="9" strokeLinecap="round" fill="none"/><circle cx="68" cy="56" r="16" stroke="#e2562b" strokeWidth="9" fill="none"/><path d="M84 56V86" stroke="#e2562b" strokeWidth="9" strokeLinecap="round" fill="none"/><rect x="63" y="51" width="10" height="10" rx="3.2" fill="#f9f1e6"/></g></svg>
        Powered by CornerQR
      </a>
    </p>
  );
}

export default function SiteFooter() {
  const config = useSiteConfig();
  // No generic "Café" stand-in: until the real name arrives the line simply goes without one.
  const cafe = config && config.cafe && config.cafe.name ? String(config.cafe.name).trim() : "";

  return (
    <footer className="site-foot">
      <p className="muted small">
        {cafe ? `${cafe} · ` : ""}QR ordering. No app needed, nothing charged beyond your bill.
      </p>
      <nav className="site-foot-links" aria-label="Site information">
        {LINKS.map(([to, label]) => (
          <Link key={to} to={cafePath(to)}>
            {label}
          </Link>
        ))}
      </nav>
      <PoweredBy />
    </footer>
  );
}
