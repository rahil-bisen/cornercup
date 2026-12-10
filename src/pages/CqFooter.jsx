import { Link } from "react-router-dom";
import { COMPANY } from "./company.js";

export default function CqFooter() {
  return (
    <footer className="cq-foot">
      <div className="cq-wrap">
        <div className="cq-footin">
          <div>
            <span className="cq-h cq-footlogo">{COMPANY.name}</span>
            <p className="cq-footaddr cq-copy">{COMPANY.address}</p>
            <p className="cq-footaddr cq-copy">
              <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> · <a href={`tel:+91${COMPANY.phone}`}>+91 {COMPANY.phone}</a>
            </p>
          </div>
          <div className="cq-footcols">
            {/* Plain links: these pages are built as static HTML, outside the app's router. */}
            <nav className="cq-footlinks" aria-label="Product">
              <a href="/qr-code-menu">QR code menu</a>
              <a href="/digital-menu">Digital menu</a>
              <a href="/qr-ordering-system">QR ordering system</a>
              <a href="/kitchen-display">Kitchen display</a>
              <a href="/pricing">Pricing</a>
              <a href="/free-qr-menu-generator">Free QR menu generator</a>
            </nav>
            <nav className="cq-footlinks" aria-label="Guides and cities">
              <a href="/guides">Guides for café owners</a>
              <a href="/cafe-menu-qr">Café menu QR</a>
              <a href="/qr-menu/pune">QR menu Pune</a>
              <a href="/qr-menu/mumbai">QR menu Mumbai</a>
              <a href="/qr-menu/bangalore">QR menu Bangalore</a>
              <a href="/qr-menu/delhi">QR menu Delhi</a>
              <a href="/qr-menu/nagpur">QR menu Nagpur</a>
              <a href="/hi/qr-code-menu" lang="hi">QR कोड मेन्यू (हिंदी)</a>
            </nav>
            <nav className="cq-footlinks" aria-label="Company and legal">
              <Link to="/about">About us</Link>
              <Link to="/contact">Contact us</Link>
              <Link to="/terms">Terms &amp; conditions</Link>
              <Link to="/privacy">Privacy policy</Link>
              <Link to="/refund-policy">Refund &amp; cancellation</Link>
              {/* Plain link: the footer is also on the static pages, outside the router. */}
              <a href="/owner">Owner login</a>
            </nav>
          </div>
        </div>
        {/* The prerendered homepage is built in one year and may be opened in the next. */}
        <p className="cq-copy2" suppressHydrationWarning>© {new Date().getFullYear()} {COMPANY.name} · cornerqr.in</p>
      </div>
    </footer>
  );
}
