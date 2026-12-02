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
          <nav className="cq-footlinks" aria-label="Company and legal">
            <Link to="/about">About us</Link>
            <Link to="/contact">Contact us</Link>
            <Link to="/terms">Terms &amp; conditions</Link>
            <Link to="/privacy">Privacy policy</Link>
            <Link to="/refund-policy">Refund &amp; cancellation</Link>
          </nav>
        </div>
        {/* The prerendered homepage is built in one year and may be opened in the next. */}
        <p className="cq-copy2" suppressHydrationWarning>© {new Date().getFullYear()} {COMPANY.name} · cornerqr.in</p>
      </div>
    </footer>
  );
}
