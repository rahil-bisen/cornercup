import { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  m,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "motion/react";
import "./home.css";
import Intro from "./Intro.jsx";
import QrCup from "./QrCup.jsx";
import CqFooter from "./CqFooter.jsx";
import TrialForm from "../components/TrialForm.jsx";
import SodaFill from "../components/SodaFill.jsx";
import { isLite } from "../lib/lite.js";
import { COMPANY } from "./company.js";
import { setPageMeta } from "../lib/seo.js";
import { SPRING, useEnter } from "../lib/motionRoot.jsx";
import { Link } from "react-router-dom";
import { MotionButton, MotionLink } from "../components/MotionButton.jsx";
import DrawUnderline from "../components/motion/DrawUnderline.jsx";
import QrBuild from "../components/motion/QrBuild.jsx";
import PrintedTicket from "../components/motion/PrintedTicket.jsx";
import FlipNumber from "../components/motion/FlipNumber.jsx";
import CupFill from "../components/motion/CupFill.jsx";
import { CountUp, Item, Reveal, useFinePointer, useMagnetic, useMounted } from "./homeMotion.jsx";

// Every effect on this page is listed in ANIMATION.md.

// Same as index.html, so coming back here from another page restores the homepage's own.
export const HOME_TITLE = "CornerQR – QR Code Menu & Ordering for Cafés in India | UPI Payments";
export const HOME_DESCRIPTION =
  "QR code menu and digital menu for cafés & restaurants in India. Guests order from their phone and pay by UPI; orders reach your kitchen. 14-day free trial.";

// ---- Fill these in. Anything left empty is hidden or worded neutrally, so the page is safe to ship. ----
const DEMO_MENU_PATH = "#try"; // the "Try it yourself" section on this page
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
const HOW = [
  ["Guest scans", "A QR code on the table or at the counter opens your menu in the phone's browser. Nothing to download."],
  ["Orders and pays", "They pick items, add a note, and pay with UPI, or choose to pay at the counter."],
  ["You prepare", "The order appears on your screen with a sound alert. Tap to move it along, and the guest sees live progress on their phone."],
];
const FEATURES = [
  ["Table or counter mode", "Dine-in QR codes per table, or one counter QR with pickup numbers that reset every day."],
  ["Online payments", "UPI payments processed by Cashfree Payments, with paid and unpaid orders kept apart on your board."],
  ["Live order board", "New, preparing and ready columns that refresh within seconds, with a sound when an order arrives."],
  ["Menu you control", "Add items, prices, photos and veg or non-veg marks. Switch an item off the moment it sells out."],
  ["Order tracking for guests", "Guests follow their order on their own phone and see when it is ready, so the counter stays calm."],
  ["Your café, your link", "Each café gets its own page, owner login and QR pack. Print them and you are live."],
];
// Also published as FAQPage structured data in the prerendered homepage (scripts/prerender.mjs).
export const FAQS = [
  ["How much does a QR code menu cost in India?", `Free tools can make a view-only QR menu that shows prices but takes no orders. CornerQR, which takes orders and UPI payments, costs ${COMPANY.price} per café per month after a 14-day free trial, with no commission on orders. You can cancel at any time before the next renewal.`],
  ["Can customers pay with UPI from the QR menu?", "Yes. Guests pay from the same screen with any UPI app, processed by Cashfree Payments, which settles the money to your bank account. An order counts as paid only once the payment is confirmed. Guests can also choose to pay at the counter."],
  ["Do customers need an app?", "No. They scan the QR code with their phone camera and the menu opens in the phone's browser. Nothing to download, no sign-up."],
  ["Can I change prices on my digital menu anytime?", "Yes. Edit a price, add an item or mark something sold out from your phone or laptop, and every table sees the change at once. The printed QR codes stay the same."],
  ["Does it work for small cafés and tea stalls?", "Yes. A small café or tea stall can use one QR code at the counter with pickup numbers that reset every day, and run the order board on the owner's phone. There is no hardware to buy."],
  ["Does it work for counter pickup as well as tables?", "Yes. Choose table service with a QR code per table, or counter pickup with one QR code and a daily pickup number."],
  ["Can I run more than one café?", "Yes. Each café has its own menu, owner login and QR codes."],
  ["Can I try it before paying?", "Yes. The first 14 days are a free pilot, and we set up your menu for you."],
];

function useCursorTrail() {
  useEffect(() => {
    const box = document.getElementById("cq-trail");
    if (!box || typeof window.matchMedia !== "function") return undefined;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || isLite()) return undefined;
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

// Thin orange bar along the top edge that fills as the page is read. CSS starts it empty; Motion takes
// over after hydration.
function ScrollProgress() {
  const mounted = useMounted();
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 200, damping: 30, restDelta: 0.001 });
  return <m.div className="cq-progress" aria-hidden="true" style={mounted ? { scaleX } : undefined} />;
}

// Fixed navigation: transparent over the hero, compact with a blurred backdrop after 80px, hidden while
// scrolling down and back as soon as the reader scrolls up (or tabs into it).
function NavBar() {
  const mounted = useMounted();
  const { scrollY } = useScroll();
  const last = useRef(0);
  const [state, setState] = useState({ compact: false, hidden: false });
  const [focused, setFocused] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => {
    const prev = last.current;
    last.current = y;
    setState((cur) => {
      const compact = y > 80;
      const hidden = !compact ? false : y > prev + 4 ? true : y < prev - 4 ? false : cur.hidden;
      return compact === cur.compact && hidden === cur.hidden ? cur : { compact, hidden };
    });
  });
  const hidden = state.hidden && !focused;
  return (
    <m.header
      className={state.compact ? "cq-navbar compact" : "cq-navbar"}
      initial={false}
      animate={mounted ? { y: hidden ? "-110%" : 0 } : undefined}
      transition={SPRING}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <div className="cq-navbg" aria-hidden="true" />
      <nav className="cq-wrap cq-nav">
        <a href="#top" className="cq-logo" aria-label="CornerQR home">
          <svg width="34" height="34" viewBox="0 0 100 100" fill="none" aria-hidden="true"><rect width="100" height="100" rx="26" fill="#1c1210"/><path d="M24 30c-4 3.5 4 6 0 10M35 24c-4 3.5 4 6 0 10" stroke="#ffffff" strokeWidth="4.4" strokeLinecap="round" fill="none"/><g transform="translate(6,17) scale(.82)"><path d="M45 46A16 16 0 1 0 45 66" stroke="#f9f1e6" strokeWidth="9" strokeLinecap="round" fill="none"/><circle cx="68" cy="56" r="16" stroke="#e2562b" strokeWidth="9" fill="none"/><path d="M84 56V86" stroke="#e2562b" strokeWidth="9" strokeLinecap="round" fill="none"/><rect x="63" y="51" width="10" height="10" rx="3.2" fill="#f9f1e6"/></g></svg>
          <span className="cq-h">CornerQR</span>
        </a>
        <div className="cq-links">
          <a href="#what">What it is</a>
          <a href="#how">How it works</a>
          <a href="#who">Who we are</a>
          <a href="#pricing">Pricing</a>
          <Link to="/owner" className="cq-ownerlink">Owner login</Link>
          <MotionLink href="#contact" className="cq-btn cq-btn-light cq-btn-sm">Start free trial</MotionLink>
        </div>
      </nav>
    </m.header>
  );
}

// The rotating last word of the headline. The first word renders plain (it is in the prerendered HTML);
// each later word slides up into place as the previous one leaves.
function RotatingWord() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setIndex((n) => n + 1), 3000);
    return () => clearInterval(id);
  }, []);
  const slideIn = useEnter({ opacity: 0, y: "0.35em" }, { opacity: 1, y: 0 });
  const enter = index > 0 ? slideIn : {};
  return (
    <span className="cq-word cq-w4 cq-amber cq-rot">
      <AnimatePresence mode="wait" initial={false}>
        <m.span key={index} className="cq-rotin" {...enter} exit={{ opacity: 0, y: "-0.35em" }} transition={{ duration: 0.22, ease: "easeOut" }}>
          {WORDS[index % WORDS.length]}
        </m.span>
      </AnimatePresence>
    </span>
  );
}

function Hero({ mode, setMode }) {
  const heroRef = useRef(null);
  const cardRef = useRef(null);
  const mounted = useMounted();
  const fine = useFinePointer();
  const reduced = useReducedMotion();
  const tryMagnet = useMagnetic();
  const getMagnet = useMagnetic();

  // Scrolling past the hero: the card shrinks a little and the dots drift (at most 40px) behind the text.
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const cardScale = useTransform(scrollYProgress, [0, 1], [1, 0.86]);
  const dotsY = useTransform(scrollYProgress, [0, 1], [0, 40]);

  // Desktop: the card tilts a few degrees towards the pointer.
  const tiltX = useMotionValue(0);
  const tiltY = useMotionValue(0);
  const rotateX = useSpring(tiltX, { stiffness: 150, damping: 18 });
  const rotateY = useSpring(tiltY, { stiffness: 150, damping: 18 });
  const tilt = fine && !reduced;
  const onPointerMove = (e) => {
    const r = cardRef.current?.getBoundingClientRect();
    if (!r) return;
    const nx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width * 1.5)));
    const ny = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height * 1.5)));
    tiltY.set(nx * 7);
    tiltX.set(-ny * 5);
  };
  const onPointerLeave = () => {
    tiltX.set(0);
    tiltY.set(0);
  };
  const live = mounted && !reduced;

  return (
    <section ref={heroRef} className="cq-hero" onPointerMove={tilt ? onPointerMove : undefined} onPointerLeave={tilt ? onPointerLeave : undefined}>
      <m.div className="cq-dots" aria-hidden="true" style={live ? { y: dotsY } : undefined} />
      <div className="cq-wrap">
        <div id="top" className="cq-herogrid">
          <div className="cq-herotext">
            <p className="cq-eyebrow cq-fu cq-d1">QR ordering for Indian cafés</p>
            {/* Visible from the first paint (it is the largest thing on the page): each word only slides up. */}
            <h1 className="cq-h cq-title">
              <span className="cq-word cq-w1">Scan.</span> <span className="cq-word cq-w2">Order.</span>{" "}
              <span className="cq-word cq-w3">Pay.</span> <RotatingWord />
            </h1>
            <p className="cq-kw cq-fu cq-d3">QR code menu and ordering system for cafés and restaurants in India</p>
            <p className="cq-lede cq-fu cq-d3">
              CornerQR turns your menu into a digital menu on every table. Guests scan the QR code menu, order from their phone and pay with UPI. The order lands straight on your kitchen screen. No app to install, no waiting for a waiter.
            </p>
            <div className="cq-cta cq-fu cq-d4">
              <MotionLink href={DEMO_MENU_PATH} className="cq-btn cq-btn-accent" primary magnetic={tryMagnet}>Try the demo menu</MotionLink>
              <MotionLink href="#contact" className="cq-btn cq-btn-ghost" magnetic={getMagnet}>Start free trial</MotionLink>
            </div>
            <p className="cq-fine cq-fu cq-d5">14 days free. Set up in a day.</p>
          </div>

          <div className="cq-cardwrap cq-fu cq-d3">
            <m.div ref={cardRef} className="cq-tilt" style={live ? { scale: cardScale, rotateX: tilt ? rotateX : 0, rotateY: tilt ? rotateY : 0 } : undefined}>
              <div className="cq-qrcard">
                <p className="cq-eyebrow cq-accent">{mode === "table" ? "Table 7" : "Counter pickup"}</p>
                <p className="cq-h cq-qrtitle">Scan to order</p>
                <QrBuild />
                <p className="cq-hint">{mode === "table" ? "Point your camera. The menu opens instantly at your table." : "Scan at the counter, order, then collect when your number is called."}</p>
                <div className="cq-seg" role="group" aria-label="Choose how the café serves">
                  <button type="button" aria-pressed={mode === "table"} className={mode === "table" ? "on" : ""} onClick={() => setMode("table")}>Table service</button>
                  <button type="button" aria-pressed={mode === "counter"} className={mode === "counter" ? "on" : ""} onClick={() => setMode("counter")}>Counter pickup</button>
                </div>
              </div>
            </m.div>
          </div>
        </div>
      </div>
    </section>
  );
}

// "How it works" as a scroll story: the side panel stays put while the three steps pass, its number
// and progress line advancing with the step being read.
function HowItWorks() {
  const ref = useRef(null);
  const mounted = useMounted();
  const [active, setActive] = useState(0);
  const [moved, setMoved] = useState(false);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 65%", "end 65%"] });
  useMotionValueEvent(scrollYProgress, "change", (v) => {
    const next = Math.min(HOW.length - 1, Math.max(0, Math.floor(v * HOW.length)));
    setActive((cur) => {
      if (cur !== next) setMoved(true);
      return next;
    });
  });
  const progress = useSpring(scrollYProgress, { stiffness: 220, damping: 32, restDelta: 0.001 });
  const slideIn = useEnter({ opacity: 0, y: "40%" }, { opacity: 1, y: 0 });
  const enter = moved ? slideIn : {};
  return (
    <section id="how" ref={ref} className={mounted ? "cq-wrap cq-sec cq-story armed" : "cq-wrap cq-sec cq-story"}>
      <Reveal as="h2" className="cq-h cq-h2">How the digital menu works</Reveal>
      <div className="cq-storygrid">
        <div className="cq-storyside" aria-hidden="true">
          <div className="cq-storynum">
            {/* Not mode="popLayout": that injects a <style> tag, which the CSP blocks. The numbers are
                stacked with CSS instead, so the old one leaves while the new one arrives. */}
            <AnimatePresence initial={false}>
              <m.span key={active} {...enter} exit={{ opacity: 0, y: "-40%" }} transition={SPRING}>
                {String(active + 1).padStart(2, "0")}
              </m.span>
            </AnimatePresence>
          </div>
          <p className="cq-storylabel">Step {active + 1} of {HOW.length}</p>
          <div className="cq-storyline cq-storyline-y"><m.div style={mounted ? { scaleY: progress } : undefined} /></div>
          <div className="cq-storyline cq-storyline-x"><m.div style={mounted ? { scaleX: progress } : undefined} /></div>
          <PrintedTicket progress={progress} className="tk-side" />
        </div>
        <ol className="cq-storysteps">
          {HOW.map(([t, d], i) => (
            <li key={t} className={active === i ? "cq-card cq-step on" : "cq-card cq-step"}>
              <p className="cq-stepno">Step {i + 1}</p>
              <h3 className="cq-h cq-h3">{t}</h3>
              <p>{d}</p>
            </li>
          ))}
        </ol>
        <PrintedTicket className="tk-inline" />
      </div>
    </section>
  );
}

// Every answer is in the HTML (search engines read it, and it matches the FAQPage data); a closed one
// is folded away by CSS, which also animates it open.
function FaqItem({ id, q, a, open, onToggle }) {
  return (
    <div className="cq-qa">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span>{q}</span>
        <span aria-hidden="true" className={open ? "cq-plus cq-plus-open" : "cq-plus"}>+</span>
      </button>
      <div id={id} className={open ? "cq-answer open" : "cq-answer"} aria-hidden={!open}>
        <div><p>{a}</p></div>
      </div>
    </div>
  );
}

function priceParts(price) {
  const match = /^(\D*)(\d[\d,]*)(.*)$/.exec(price || "");
  return match ? { prefix: match[1], to: Number(match[2].replace(/,/g, "")), suffix: match[3] } : null;
}

export default function Home() {
  const [mode, setMode] = useState("table");
  const [qty, setQty] = useState({});
  const [stage, setStage] = useState(0);
  const [faq, setFaq] = useState(-1);
  const sodaLevel = useRef(null);

  useCursorTrail();

  useEffect(() => {
    setPageMeta({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" });
  }, []);

  const count = DEMO_MENU.reduce((n, item) => n + (qty[item.id] || 0), 0);
  const sum = DEMO_MENU.reduce((n, item) => n + (qty[item.id] || 0) * item.price, 0);
  const lines = DEMO_MENU.filter((item) => qty[item.id]).map((item) => `${qty[item.id]} × ${item.name}`).join(", ");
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
  const price = priceParts(MONTHLY_PRICE);
  const canPlace = count > 0 && stage === 0;

  return (
    <div className="cqhome">
      <Intro />
      <ScrollProgress />
      <div id="cq-trail" aria-hidden="true">
        {TRAIL_SIZES.map((_, i) => (
          <span key={i} />
        ))}
      </div>
      <NavBar />

      <Hero mode={mode} setMode={setMode} />

      <section id="what" className="cq-wrap cq-sec">
        <Reveal group className="cq-split">
          <div>
            <Item as="p" className="cq-eyebrow cq-accent">What is CornerQR</Item>
            <Item as="h2" className="cq-h cq-h2">A QR code menu that takes <DrawUnderline>orders</DrawUnderline>, not just shows a menu</Item>
          </div>
          <div className="cq-prose">
            <Item as="p">Most QR menus are a PDF. CornerQR is a full <a className="cq-inline" href="/qr-ordering-system">QR ordering system</a> for cafés. Your guests browse a live <a className="cq-inline" href="/digital-menu">digital menu</a>, add items to a cart, and pay online or at the counter. You see each order the moment it is placed, with an order number, and move it from new to preparing to ready on the <a className="cq-inline" href="/kitchen-display">kitchen screen</a>.</Item>
            <Item as="p">It works for table service and for counter pickup. One café or many, each with its own menu, its own owner login and its own QR codes. <a className="cq-inline" href="/qr-code-menu">More about the QR code menu</a>.</Item>
          </div>
        </Reveal>
      </section>

      <HowItWorks />

      <section id="try" className="cq-wrap cq-sec">
        <Reveal group>
          <Item as="p" className="cq-eyebrow cq-accent">Try it yourself</Item>
          <Item as="h2" className="cq-h cq-h2">Order as a guest, then <DrawUnderline>watch</DrawUnderline> the café screen</Item>
          <Item as="p" className="cq-sub">Tap items, place the order, and see exactly what your team would see. This is an example menu, not a real order.</Item>
        </Reveal>
        <Reveal group className="cq-demo">
          <Item className="cq-phone">
            <p className="cq-label">Guest phone · Example menu</p>
            {DEMO_MENU.map((item) => (
              <div key={item.id} className="cq-row">
                <div><div className="cq-b">{item.name}</div><div className="cq-small">₹{item.price}</div></div>
                <div className="cq-qty">
                  <MotionButton aria-label={`Remove one ${item.name}`} onClick={() => change(item.id, -1)}>−</MotionButton>
                  <span>{qty[item.id] || 0}</span>
                  <MotionButton className="dark" aria-label={`Add one ${item.name}`} onClick={() => change(item.id, 1)}>+</MotionButton>
                </div>
              </div>
            ))}
            <div className="cq-total"><span>Total</span><span>₹{sum}</span></div>
            <MotionButton
              className={`cq-btn cq-place${canPlace ? " ready" : ""}`}
              primary={canPlace}
              arrow={false}
              onClick={() => canPlace && setStage(1)}
            >
              {stage > 0 ? "Order placed" : count > 0 ? `Place order · ₹${sum}` : "Add an item to order"}
            </MotionButton>
          </Item>
          <Item className="cq-screen">
            <p className="cq-label cq-amber">Café screen · Live orders</p>
            {stage > 0 ? (
              <>
                <div className="cq-order">
                  <div className="cq-orderhead"><span className="cq-h cq-ordernum">Order <FlipNumber value="#24" /></span><span className="cq-orderstate"><CupFill status={["new", "preparing", "ready"][stage - 1]} size={36} /><span className={stage === 3 ? "cq-badge badge-pulse" : "cq-badge"}>{STEPS[stage - 1]}</span></span></div>
                  <p>{lines}</p>
                  <div className="cq-steps">
                    {STEPS.map((l, i) => (
                      <div key={l} className={stage === i + 1 ? "now" : stage > i + 1 ? "done" : ""}>{l}</div>
                    ))}
                  </div>
                  <MotionButton className="cq-btn cq-btn-accent cq-full" primary onClick={advance}>
                    {["", "Start preparing", "Mark as ready", "Reset the demo"][stage]}
                  </MotionButton>
                </div>
                <p className="cq-note">{GUEST_NOTES[stage]}</p>
              </>
            ) : (
              <div className="cq-empty">Orders appear here the moment a guest places one, with a sound alert on your real screen.</div>
            )}
          </Item>
        </Reveal>
      </section>

      <section className="cq-band">
        <div className="cq-wrap cq-bandin">
          <Reveal group>
            <Item as="p" className="cq-eyebrow cq-accent">Built for cafés</Item>
            <Item as="h2" className="cq-h cq-h2">QR ordering with everything a <DrawUnderline>busy</DrawUnderline> counter needs</Item>
          </Reveal>
          <Reveal group className="cq-feats">
            {FEATURES.map(([t, d]) => (
              <Item key={t} className="cq-feat"><h3>{t}</h3><p>{d}</p></Item>
            ))}
          </Reveal>
        </div>
      </section>

      <QrCup />

      <section id="who" className="cq-wrap cq-sec">
        <Reveal group className="cq-split">
          <div>
            <Item as="p" className="cq-eyebrow cq-accent">Who we are</Item>
            <Item as="h2" className="cq-h cq-h2">We build ordering tools for independent cafés</Item>
          </div>
          <div className="cq-prose">
            <Item as="p">CornerQR is a small team that believes a neighbourhood café should have the same easy ordering as a big chain, without the big-chain price or the hassle.</Item>
            <Item as="p">{TEAM_STORY || "We set up your menu, give you your QR codes and stay on call when you open."}</Item>
          </div>
        </Reveal>
      </section>

      <section id="pricing" className="cq-wrap cq-sec">
        <Reveal group>
          <Item as="p" className="cq-eyebrow cq-accent">Pricing</Item>
          <Item as="h2" className="cq-h cq-h2">Start <DrawUnderline>free</DrawUnderline>, pay when it works for you</Item>
          <Item as="p" className="cq-sub">CornerQR charges cafés a flat monthly subscription for the software, with no commission on orders. Prices are in Indian rupees. <a className="cq-inline" href="/pricing">See full pricing</a>.</Item>
        </Reveal>
        <Reveal group className="cq-plans">
          <Item className="cq-plan cq-dark">
            <p className="cq-eyebrow cq-amber">Free pilot</p>
            <p className="cq-h cq-price">₹0</p>
            <p className="cq-mute2">for your first 14 days</p>
            <ul><li>Menu setup done for you</li><li>QR codes for every table or counter</li><li>Owner dashboard and live order board</li><li>Online payments switched on</li></ul>
            <MotionLink href="#contact" className="cq-btn cq-btn-accent" primary>Start free trial</MotionLink>
          </Item>
          <Item className="cq-plan">
            <p className="cq-eyebrow cq-accent">Monthly plan</p>
            <p className="cq-h cq-price">{price ? <CountUp {...price} /> : MONTHLY_PRICE || "Ask us"}</p>
            <p className="cq-mute3">per café, per month, after the 14-day free trial. Cancel any time.</p>
            <ul><li>Everything in the free pilot</li><li>Unlimited orders and tables</li><li>Support by email, phone and WhatsApp</li><li>Payment gateway charges are billed by Cashfree Payments</li></ul>
            <MotionLink href="#contact" className="cq-btn cq-btn-dark">Ask about this plan</MotionLink>
            {COMPANY.payLink && (
              <p className="cq-paylink"><a href={COMPANY.payLink} target="_blank" rel="noopener noreferrer">Already on CornerQR? Pay your plan →</a></p>
            )}
          </Item>
        </Reveal>
      </section>

      <section className="cq-wrap cq-faq">
        <Reveal as="h2" className="cq-h cq-h2s">Questions cafés ask about QR menus</Reveal>
        {FAQS.map(([q, a], i) => (
          <FaqItem key={q} id={`faq-${i}`} q={q} a={a} open={faq === i} onToggle={() => setFaq(faq === i ? -1 : i)} />
        ))}
      </section>

      <section id="contact" className="cq-wrap cq-sec cq-lastsec">
        <Reveal group className="cq-contact">
          <SodaFill levelRef={sodaLevel} />
          <Item as="p" className="cq-contacteyebrow" ref={sodaLevel}>Get started</Item>
          <Item as="h2" className="cq-h cq-bigh">Start your 14-day free trial</Item>
          <Item as="p" className="cq-contactlede">Message us and we will have your demo menu ready to scan within a day.</Item>
          <Item className="cq-trialwrap"><TrialForm /></Item>
          <Item className="cq-chips">
            <a className="cq-chip" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
            <a className="cq-chip" href={`tel:+91${COMPANY.phone}`}>+91 {COMPANY.phone}</a>
          </Item>
          <Item className="cq-cta cq-center">
            <MotionLink href={DEMO_MENU_PATH} className="cq-btn cq-btn-dark" primary>Try the demo menu</MotionLink>
            {contactLink && <MotionLink href={contactLink} className="cq-btn cq-btn-light" target="_blank" rel="noopener noreferrer">Message us on WhatsApp</MotionLink>}
          </Item>
        </Reveal>
      </section>

      <CqFooter />
    </div>
  );
}
