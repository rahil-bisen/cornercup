import { useEffect, useRef } from "react";
import "./qr-cup.css";
import { isLite } from "../lib/lite.js";

const PHOTOS = [
  ["masala", "₹20"],
  ["ginger", "₹25"],
  ["kulhad", "₹30"],
  ["coffee", "₹70"],
];
const CHIPS = ["Live menu", "UPI ready", "Order #12 · ready"];

// Home scroll story: a QR code of 3D cubes assembles, is scanned, then becomes a steaming cup of chai.
export default function QrCup() {
  const ref = useRef(null);
  // The effect's script loads only as the section comes near, so it stays out of the first download.
  useEffect(() => {
    const node = ref.current;
    let live = true;
    let destroy = null;
    const start = () =>
      import("./qrCup.js").then(({ mountQrCup }) => {
        // Lite: the script's still path draws the finished cup once, with no animation loop.
        if (live) destroy = mountQrCup(node, { still: isLite() });
      });
    if (typeof IntersectionObserver !== "function") {
      start();
      return () => (live = false);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        start();
      },
      { rootMargin: "800px 0px" }
    );
    io.observe(node);
    return () => {
      live = false;
      io.disconnect();
      if (typeof destroy === "function") destroy();
    };
  }, []);
  return (
    <section ref={ref} className="qc" aria-label="One scan: a QR code turns into your live menu, ready to order and pay by UPI">
      <div className="qc-stick">
        <canvas className="qc-canvas" aria-hidden="true" />
        <div className="qc-cap">
          <div className="qc-t0">
            <p className="qc-eyebrow">Every table</p>
            <h2 className="cq-h">It starts with <em>one scan.</em></h2>
            <p>A QR code on the table. No app to install, no account to make.</p>
          </div>
          <div className="qc-t1">
            <p className="qc-eyebrow">Scanning</p>
            <h2 className="cq-h">Point. <em>Open.</em></h2>
            <p>The camera does the rest. Your guest lands on your menu in about a second.</p>
          </div>
          <div className="qc-t2">
            <p className="qc-eyebrow">CornerQR</p>
            <h2 className="cq-h">Scan. Order. <em>Sip.</em></h2>
            <p>Real photos, live prices and UPI at checkout. Orders land straight on your counter screen.</p>
            <a className="cq-btn cq-btn-dark qc-cta" href="#try" tabIndex={-1}>Try the demo menu</a>
          </div>
        </div>
        {PHOTOS.map(([f, price]) => (
          <div key={f} className="qc-fl qc-ph" aria-hidden="true">
            <img src={`/img/cup/${f}.webp`} alt="" width="200" height="200" loading="lazy" decoding="async" />
            <b>{price}</b>
          </div>
        ))}
        {CHIPS.map((c) => (
          <div key={c} className="qc-fl qc-chip" aria-hidden="true"><i />{c}</div>
        ))}
        <div className="qc-hint" aria-hidden="true">scroll</div>
        <div className="qc-bar" aria-hidden="true"><i /></div>
      </div>
    </section>
  );
}
