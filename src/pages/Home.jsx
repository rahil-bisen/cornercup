import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import "./home.css";
import CqFooter from "./CqFooter.jsx";
import { COMPANY } from "./company.js";
import { setPageMeta } from "../lib/seo.js";

// Same as index.html, so coming back here from another page restores the homepage's own.
const HOME_TITLE = "CornerQR – QR code ordering for cafés in India";
const HOME_DESCRIPTION =
  "CornerQR lets guests scan a QR code, order from their phone and pay by UPI or card. Orders land on your kitchen screen. Free pilot for your first café.";

// ---- Fill these in. Anything left empty is hidden or worded neutrally, so the page is safe to ship. ----
const DEMO_MENU_PATH = "/c/counter-cafe/menu"; // the live demo café guests can try
const WHATSAPP_NUMBER = COMPANY.whatsapp;
const MONTHLY_PRICE = COMPANY.price;
const TEAM_STORY = ""; // one or two sentences; empty shows a short generic line

const WORDS = ["Sip.", "Snack.", "Smile."];
const DEMO_MENU = [
  { id: "chai", name: "Masala Chai", price: 30 },
  { id: "coffee", name: "Filter Coffee", price: 50 },
  { id: "samosa", name: "Samosa (2 pcs)", price: 40 },
  { id: "brownie", name: "Brownie", price: 110 },
];
const STEPS = ["New", "Preparing", "Ready"];
const GUEST_NOTES = [
  "",
  'The guest sees "Order received" on their phone.',
  'The guest sees "Being prepared".',
  'The guest sees "Ready, please collect" and your team calls the number.',
];
const FAQS = [
  ["Do my guests need to install an app?", "No. They scan the QR code and the menu opens in their phone browser."],
  ["How do I get paid?", "Online payments go through Razorpay, and Razorpay settles the money to your bank account. Guests can also choose to pay at the counter."],
  ["Does it work for counter pickup as well as tables?", "Yes. Choose table service with a QR code per table, or counter pickup with one QR code and a pickup number that resets daily."],
  ["Can I run more than one café?", "Yes. Each café has its own menu, owner login and QR codes."],
  ["What does CornerQR cost?", `${COMPANY.price} per café per month in Indian rupees, after a free first month. You can cancel at any time before the next renewal.`],
  ["Can I try it before paying?", "Yes. The first month is a free pilot, and we set up your menu for you."],
];

function useCursorTrail() {
  useEffect(() => {
    const box = document.getElementById("cq-trail");
    if (!box || typeof window.matchMedia !== "function") return undefined;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    if (window.matchMedia("(pointer: coarse)").matches) return undefined;
    const bits = Array.from(box.children);
    // Sized here, not with a style attribute: the homepage is prerendered, and the CSP blocks style
    // attributes in served HTML (setting them from script is allowed).
    bits.forEach((el, i) => {
      el.style.width = el.style.height = `${TRAIL_SIZES[i]}px`;
      el.style.background = TRAIL_COLOURS[i % TRAIL_COLOURS.length];
    });
    const pts = bits.map(() => ({ x: 0, y: 0 }));
    const mouse = { x: 0, y: 0 };
    let raf = 0;
    let fade = 0;
    let seen = false;
    const tick = () => {
      let moving = false;
      let tx = mouse.x;
      let ty = mouse.y;
      bits.forEach((el, i) => {
        const q = pts[i];
        const k = 0.34 - i * 0.02;
        q.x += (tx - q.x) * k;
        q.y += (ty - q.y) * k;
        if (Math.abs(tx - q.x) + Math.abs(ty - q.y) > 0.6) moving = true;
        el.style.transform = `translate3d(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px,0) rotate(${i * 28}deg)`;
        el.style.opacity = String(0.95 - i / (bits.length + 2));
        tx = q.x;
        ty = q.y;
      });
      raf = moving ? requestAnimationFrame(tick) : 0;
    };
    const onMove = (e) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      if (!seen) {
        seen = true;
        pts.forEach((q) => {
          q.x = mouse.x;
          q.y = mouse.y;
        });
      }
      box.style.opacity = "1";
      clearTimeout(fade);
      fade = setTimeout(() => {
        box.style.opacity = "0";
      }, 700);
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onLeave = (e) => {
      if (!e.relatedTarget) box.style.opacity = "0";
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    document.addEventListener("mouseout", onLeave);
    return () => {
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseout", onLeave);
      clearTimeout(fade);
      cancelAnimationFrame(raf);
    };
  }, []);
}

const TRAIL_SIZES = [11, 9, 12, 8, 10, 7, 9, 6, 8, 6, 5, 4];
const TRAIL_COLOURS = ["#c2410c", "#e7a24a", "#241711", "#fbf3e8"];

export default function Home() {
  const [wordIndex, setWordIndex] = useState(0);
  const [mode, setMode] = useState("table");
  const [qty, setQty] = useState({});
  const [stage, setStage] = useState(0);
  const [faq, setFaq] = useState(-1);

  useCursorTrail();

  useEffect(() => {
    setPageMeta({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" });
    const id = setInterval(() => setWordIndex((n) => n + 1), 3000);
    return () => clearInterval(id);
  }, []);

  const count = DEMO_MENU.reduce((n, m) => n + (qty[m.id] || 0), 0);
  const sum = DEMO_MENU.reduce((n, m) => n + (qty[m.id] || 0) * m.price, 0);
  const lines = DEMO_MENU.filter((m) => qty[m.id]).map((m) => `${qty[m.id]} × ${m.name}`).join(", ");
  const change = (id, d) => {
    if (stage > 0) return;
    setQty((q) => ({ ...q, [id]: Math.max(0, (q[id] || 0) + d) }));
  };
  const advance = () => {
    if (stage >= 3) {
      setStage(0);
      setQty({});
    } else if (stage > 0) {
      setStage(stage + 1);
    }
  };
  const contactLink = WHATSAPP_NUMBER ? `https://wa.me/${WHATSAPP_NUMBER}` : null;

  return (
    <div className="cqhome">
      <div id="cq-trail" aria-hidden="true">
        {TRAIL_SIZES.map((_, i) => (
          <span key={i} />
        ))}
      </div>

      <section className="cq-hero">
        <div className="cq-wrap">
          <nav className="cq-nav">
            <a href="#top" className="cq-logo" aria-label="CornerQR home">
              <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="30" height="30" rx="8" fill="#c2410c" />
                <rect x="8" y="8" width="7" height="7" rx="1.5" fill="#fbf3e8" />
                <rect x="19" y="8" width="7" height="7" rx="1.5" fill="#fbf3e8" />
                <rect x="8" y="19" width="7" height="7" rx="1.5" fill="#fbf3e8" />
                <rect x="19" y="19" width="3.5" height="3.5" fill="#fbf3e8" />
                <rect x="22.5" y="22.5" width="3.5" height="3.5" fill="#fbf3e8" />
              </svg>
              <span className="cq-h">CornerQR</span>
            </a>
            <div className="cq-links">
              <a href="#what">What it is</a>
              <a href="#how">How it works</a>
              <a href="#who">Who we are</a>
              <a href="#pricing">Pricing</a>
              <Link to="/contact" className="cq-btn cq-btn-light cq-btn-sm">Contact us</Link>
            </div>
          </nav>

          <div id="top" className="cq-herogrid">
            <div className="cq-herotext">
              <p className="cq-eyebrow cq-fu cq-d1">QR ordering for Indian cafés</p>
              <h1 className="cq-h cq-title cq-fu cq-d2">
                Scan. Order. Pay. <span className="cq-amber">{WORDS[wordIndex % WORDS.length]}</span>
              </h1>
              <p className="cq-lede cq-fu cq-d3">
                CornerQR puts your menu on every table. Guests scan a QR code, order from their phone and pay with UPI or card. The order lands straight on your kitchen screen. No app to install, no waiting for a waiter.
              </p>
              <div className="cq-cta cq-fu cq-d4">
                <a href={DEMO_MENU_PATH} className="cq-btn cq-btn-accent">Try the demo menu</a>
                <a href="#contact" className="cq-btn cq-btn-ghost">Get it for my café</a>
              </div>
              <p className="cq-fine cq-fu cq-d5">Free pilot for your first café. Set up in a day.</p>
            </div>

            <div className="cq-cardwrap cq-fu cq-d3">
              <div className="cq-qrcard">
                <p className="cq-eyebrow cq-accent">{mode === "table" ? "Table 7" : "Counter pickup"}</p>
                <p className="cq-h cq-qrtitle">Scan to order</p>
                <div className="cq-qrbox">
                  <svg viewBox="0 0 200 200" role="img" aria-label="Illustration of a QR code">
                    <rect width="200" height="200" rx="14" fill="#fff" />
                    <g fill="#241711"><rect x="16" y="16" width="52" height="52" rx="6" /><rect x="132" y="16" width="52" height="52" rx="6" /><rect x="16" y="132" width="52" height="52" rx="6" /></g>
                    <g fill="#fff"><rect x="26" y="26" width="32" height="32" rx="3" /><rect x="142" y="26" width="32" height="32" rx="3" /><rect x="26" y="142" width="32" height="32" rx="3" /></g>
                    <g fill="#241711"><rect x="35" y="35" width="14" height="14" rx="2" /><rect x="151" y="35" width="14" height="14" rx="2" /><rect x="35" y="151" width="14" height="14" rx="2" />
                      <rect x="82" y="16" width="12" height="12" /><rect x="100" y="28" width="12" height="12" /><rect x="82" y="46" width="12" height="12" /><rect x="108" y="52" width="12" height="12" /><rect x="16" y="82" width="12" height="12" /><rect x="40" y="88" width="12" height="12" /><rect x="82" y="82" width="12" height="12" /><rect x="104" y="94" width="12" height="12" /><rect x="132" y="82" width="12" height="12" /><rect x="160" y="94" width="12" height="12" /><rect x="82" y="116" width="12" height="12" /><rect x="108" y="126" width="12" height="12" /><rect x="136" y="116" width="12" height="12" /><rect x="82" y="150" width="12" height="12" /><rect x="104" y="166" width="12" height="12" /><rect x="132" y="146" width="12" height="12" /><rect x="156" y="136" width="12" height="12" /><rect x="164" y="164" width="12" height="12" /></g>
                  </svg>
                  <div className="cq-scanline" aria-hidden="true" />
                  <i className="cq-brk cq-tl" aria-hidden="true" /><i className="cq-brk cq-tr" aria-hidden="true" /><i className="cq-brk cq-bl" aria-hidden="true" /><i className="cq-brk cq-br" aria-hidden="true" />
                </div>
                <div className="cq-okrow">
                  <span className="cq-ok" aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e7a24a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5 9-10" /></svg>
                    Scanned · menu opened
                  </span>
                </div>
                <p className="cq-hint">{mode === "table" ? "Point your camera. The menu opens instantly at your table." : "Scan at the counter, order, then collect when your number is called."}</p>
                <div className="cq-seg" role="group" aria-label="Choose how the café serves">
                  <button type="button" aria-pressed={mode === "table"} className={mode === "table" ? "on" : ""} onClick={() => setMode("table")}>Table service</button>
                  <button type="button" aria-pressed={mode === "counter"} className={mode === "counter" ? "on" : ""} onClick={() => setMode("counter")}>Counter pickup</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="what" className="cq-wrap cq-sec">
        <div className="cq-split">
          <div>
            <p className="cq-eyebrow cq-accent">What is CornerQR</p>
            <h2 className="cq-h cq-h2 cq-rv">A QR menu that takes orders, not just shows a menu</h2>
          </div>
          <div className="cq-copy">
            <p>Most QR menus are a PDF. CornerQR is a full ordering system for cafés. Your guests browse a live menu, add items to a cart, and pay online or at the counter. You see each order the moment it is placed, with an order number, and move it from new to preparing to ready.</p>
            <p>It works for table service and for counter pickup. One café or many, each with its own menu, its own owner login and its own QR codes.</p>
          </div>
        </div>
      </section>

      <section id="how" className="cq-wrap cq-sec">
        <h2 className="cq-h cq-h2 cq-rv">How it works</h2>
        <div className="cq-cards">
          {[
            ["01", "Guest scans", "A QR code on the table or at the counter opens your menu in the phone's browser. Nothing to download."],
            ["02", "Orders and pays", "They pick items, add a note, and pay with UPI, card, netbanking or wallet, or choose to pay at the counter."],
            ["03", "You prepare", "The order appears on your screen with a sound alert. Tap to move it along, and the guest sees live progress on their phone."],
          ].map(([n, t, d]) => (
            <div key={n} className="cq-card cq-lift cq-rv">
              <div className="cq-num" aria-hidden="true">{n}</div>
              <h3 className="cq-h cq-h3">{t}</h3>
              <p>{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="try" className="cq-wrap cq-sec">
        <p className="cq-eyebrow cq-accent">Try it yourself</p>
        <h2 className="cq-h cq-h2 cq-rv">Order as a guest, then watch the café screen</h2>
        <p className="cq-sub">Tap items, place the order, and see exactly what your team would see. This is an example menu, not a real order.</p>
        <div className="cq-demo">
          <div className="cq-phone">
            <p className="cq-label">Guest phone · Example menu</p>
            {DEMO_MENU.map((m) => (
              <div key={m.id} className="cq-row">
                <div><div className="cq-b">{m.name}</div><div className="cq-small">₹{m.price}</div></div>
                <div className="cq-qty">
                  <button type="button" aria-label={`Remove one ${m.name}`} onClick={() => change(m.id, -1)}>−</button>
                  <span>{qty[m.id] || 0}</span>
                  <button type="button" className="dark" aria-label={`Add one ${m.name}`} onClick={() => change(m.id, 1)}>+</button>
                </div>
              </div>
            ))}
            <div className="cq-total"><span>Total</span><span>₹{sum}</span></div>
            <button type="button" className={`cq-btn cq-place${count > 0 && stage === 0 ? " ready" : ""}`} onClick={() => count > 0 && stage === 0 && setStage(1)}>
              {stage > 0 ? "Order placed" : count > 0 ? `Place order · ₹${sum}` : "Add an item to order"}
            </button>
          </div>
          <div className="cq-screen">
            <p className="cq-label cq-amber">Café screen · Live orders</p>
            {stage > 0 ? (
              <>
                <div className="cq-order">
                  <div className="cq-orderhead"><span className="cq-h cq-ordernum">Order #24</span><span className="cq-badge">{STEPS[stage - 1]}</span></div>
                  <p>{lines}</p>
                  <div className="cq-steps">
                    {STEPS.map((l, i) => (
                      <div key={l} className={stage === i + 1 ? "now" : stage > i + 1 ? "done" : ""}>{l}</div>
                    ))}
                  </div>
                  <button type="button" className="cq-btn cq-btn-accent cq-full" onClick={advance}>
                    {["", "Start preparing", "Mark as ready", "Reset the demo"][stage]}
                  </button>
                </div>
                <p className="cq-note">{GUEST_NOTES[stage]}</p>
              </>
            ) : (
              <div className="cq-empty">Orders appear here the moment a guest places one, with a sound alert on your real screen.</div>
            )}
          </div>
        </div>
      </section>

      <section className="cq-band">
        <div className="cq-wrap cq-bandin">
          <p className="cq-eyebrow cq-accent">Built for cafés</p>
          <h2 className="cq-h cq-h2 cq-rv">Everything a busy counter needs</h2>
          <div className="cq-feats">
            {[
              ["Table or counter mode", "Dine-in QR codes per table, or one counter QR with pickup numbers that reset every day."],
              ["Online payments", "UPI, cards, netbanking and wallets through Razorpay, with paid and unpaid orders kept apart on your board."],
              ["Live order board", "New, preparing and ready columns that refresh within seconds, with a sound when an order arrives."],
              ["Menu you control", "Add items, prices, photos and veg or non-veg marks. Switch an item off the moment it sells out."],
              ["Order tracking for guests", "Guests follow their order on their own phone and see when it is ready, so the counter stays calm."],
              ["Your café, your link", "Each café gets its own page, owner login and QR pack. Print them and you are live."],
            ].map(([t, d]) => (
              <div key={t} className="cq-feat cq-lift cq-rv"><h3>{t}</h3><p>{d}</p></div>
            ))}
          </div>
        </div>
      </section>

      <section className="cq-wrap cq-sec">
        <h2 className="cq-h cq-h2 cq-rv">Paper menu vs CornerQR</h2>
        <div className="cq-table cq-rv" role="table" aria-label="Paper menu compared with CornerQR">
          <div className="cq-tr cq-th" role="row"><div role="columnheader" /><div role="columnheader">Paper menu</div><div role="columnheader" className="cq-amber">CornerQR</div></div>
          {[
            ["Changing a price", "Reprint the menu", "Edit it, live in seconds"],
            ["Taking an order", "A waiter writes it down", "Straight onto your screen"],
            ["Paying", "Wait for the bill", "UPI or card on their phone"],
            ["Sold out items", "Found out at the table", "Switched off in one tap"],
          ].map(([a, b, c]) => (
            <div key={a} className="cq-tr" role="row"><div role="cell" className="cq-b">{a}</div><div role="cell" className="cq-mute">{b}</div><div role="cell">{c}</div></div>
          ))}
        </div>
      </section>

      <section id="who" className="cq-wrap cq-sec">
        <div className="cq-split">
          <div>
            <p className="cq-eyebrow cq-accent">Who we are</p>
            <h2 className="cq-h cq-h2 cq-rv">We build ordering tools for independent cafés</h2>
          </div>
          <div className="cq-copy">
            <p>CornerQR is a small team that believes a neighbourhood café should have the same easy ordering as a big chain, without the big-chain price or the hassle.</p>
            <p>{TEAM_STORY || "We set up your menu, give you your QR codes and stay on call when you open."}</p>
          </div>
        </div>
      </section>

      <section id="pricing" className="cq-wrap cq-sec">
        <p className="cq-eyebrow cq-accent">Pricing</p>
        <h2 className="cq-h cq-h2 cq-rv">Start free, pay when it works for you</h2>
        <p className="cq-sub">CornerQR charges cafés a flat monthly subscription for the software. Prices are in Indian rupees.</p>
        <div className="cq-plans">
          <div className="cq-plan cq-dark">
            <p className="cq-eyebrow cq-amber">Free pilot</p>
            <p className="cq-h cq-price">₹0</p>
            <p className="cq-mute2">for your first month</p>
            <ul><li>Menu setup done for you</li><li>QR codes for every table or counter</li><li>Owner dashboard and live order board</li><li>Online payments switched on</li></ul>
            <a href="#contact" className="cq-btn cq-btn-accent">Start the free pilot</a>
          </div>
          <div className="cq-plan">
            <p className="cq-eyebrow cq-accent">Monthly plan</p>
            <p className="cq-h cq-price">{MONTHLY_PRICE || "Ask us"}</p>
            <p className="cq-mute3">per café, per month, after the free first month. Cancel any time.</p>
            <ul><li>Everything in the free pilot</li><li>Unlimited orders and tables</li><li>Support by email, phone and WhatsApp</li><li>Payment gateway charges are billed by Razorpay</li></ul>
            <a href="#contact" className="cq-btn cq-btn-dark">Ask about this plan</a>
          </div>
        </div>
      </section>

      <section className="cq-wrap cq-faq">
        <h2 className="cq-h cq-h2s cq-rv">Questions cafés ask</h2>
        {FAQS.map(([q, a], i) => (
          <div key={q} className="cq-qa">
            <button type="button" aria-expanded={faq === i} onClick={() => setFaq(faq === i ? -1 : i)}>
              <span>{q}</span>
              <span aria-hidden="true" className={faq === i ? "cq-plus cq-plus-open" : "cq-plus"}>+</span>
            </button>
            {faq === i && <p className="cq-pop">{a}</p>}
          </div>
        ))}
      </section>

      <section id="contact" className="cq-wrap cq-sec cq-lastsec">
        <div className="cq-contact">
          <p className="cq-contacteyebrow">Get started</p>
          <h2 className="cq-h cq-bigh">Want this at your café?</h2>
          <p className="cq-contactlede">Message us and we will have your demo menu ready to scan within a day.</p>
          <div className="cq-chips">
            <a className="cq-chip" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
            <a className="cq-chip" href={`tel:+91${COMPANY.phone}`}>+91 {COMPANY.phone}</a>
          </div>
          <div className="cq-cta cq-center">
            <a href={DEMO_MENU_PATH} className="cq-btn cq-btn-dark">Try the demo menu</a>
            {contactLink && <a href={contactLink} className="cq-btn cq-btn-light" target="_blank" rel="noopener noreferrer">Message us on WhatsApp</a>}
          </div>
        </div>
      </section>

      <CqFooter />
    </div>
  );
}
