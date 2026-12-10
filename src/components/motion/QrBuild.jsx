// <QrBuild>: the hero card's QR code, which builds itself. Its squares start scattered (up to 60px off,
// turned, transparent) and fly into the grid on a spring, 10ms apart, from the centre out; then the scan
// beam runs once and the "Order received" pill pops. It replays only after the card has been fully out
// of view and comes back.
//
// Props: pill (the pill's text), label (the code's accessible name), off (true: no intro, just the code).
//
// The squares are HTML spans in a 21 × 21 CSS grid (empty cells are plain spans), so their transform and
// opacity run on the compositor: animating SVG children instead made every frame repaint the SVG on the
// main thread. The page is prerendered and the CSP blocks style attributes, so the server renders the
// finished code, with no inline positions.
// CSS (home.css, .qb) keeps the squares hidden for the first moments and shows them by itself at 3.5s
// if this never takes over; reduced motion shows the finished code and pill at once.
import { useEffect, useRef, useState } from "react";
import { m, useReducedMotion } from "motion/react";
import { isLite } from "../../lib/lite.js";

const N = 21;
const FINDERS = [
  ["tl", 0, 0],
  ["tr", N - 7, 0],
  ["bl", 0, N - 7],
];
const inFinderZone = (c, r) => FINDERS.some(([, fc, fr]) => c >= fc - 1 && c <= fc + 7 && r >= fr - 1 && r <= fr + 7);

// Small seeded random numbers, so the pattern and the scatter are the same on the server and in the page.
function random(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildPattern() {
  const rand = random(24);
  const scatter = () => ({ dx: (rand() * 2 - 1) * 60, dy: (rand() * 2 - 1) * 60, r: (rand() * 2 - 1) * 90 });
  const cells = []; // row by row; null for an empty cell
  const pieces = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const on = !inFinderZone(c, r) && rand() <= 0.42;
      const piece = on ? { c, r, ...scatter() } : null;
      cells.push(piece);
      if (piece) pieces.push(piece);
    }
  }
  const finders = FINDERS.map(([pos, c, r]) => ({ pos, c: c + 3, r: r + 3, ...scatter() }));
  // Built from the centre out: each piece waits 10ms more than the one before it.
  const mid = (N - 1) / 2;
  const all = [...finders, ...pieces].sort((a, b) => Math.hypot(a.c - mid, a.r - mid) - Math.hypot(b.c - mid, b.r - mid));
  all.forEach((p, i) => {
    p.order = i;
  });
  all[all.length - 1].last = true;
  return { cells, finders, count: all.length };
}

const { cells: CELLS, finders: FINDER_PIECES, count: COUNT } = buildPattern();

const FLY = {
  scattered: (p) => ({ x: p.dx, y: p.dy, rotate: p.r, opacity: 0, transition: { duration: 0 } }),
  built: (p) => ({
    x: 0,
    y: 0,
    rotate: 0,
    opacity: 1,
    transition: { type: "spring", visualDuration: 0.4, bounce: 0.25, delay: p.order * 0.01 },
  }),
};

export default function QrBuild({ pill = "Order received", label = "Illustration of a QR code", off = false }) {
  const reduced = useReducedMotion();
  // rest (as rendered) → scatter → build → scan → done
  const [phase, setPhase] = useState("rest");
  const away = useRef(true); // fully out of view since the last build

  // Viewport events only fire once Motion's features are in, so this needs no "ready" check (reading one
  // here raced: the event could arrive before the re-render that made it true, and the intro never ran).
  const enter = () => {
    if (reduced || off || isLite() || !away.current) return;
    away.current = false;
    // Already on screen when the page opened and the squares have shown (slow scripts): leave them be.
    setPhase((p) => (p === "rest" && performance.now() > 3400 && window.scrollY < 10 ? "done" : "scatter"));
  };

  useEffect(() => {
    if (phase === "scatter") {
      const frame = requestAnimationFrame(() => setPhase("build"));
      return () => cancelAnimationFrame(frame);
    }
    if (phase === "build") {
      // In case the spring's completion is never reported (a hidden tab), move on anyway.
      const timer = setTimeout(() => setPhase((p) => (p === "build" ? "scan" : p)), 2600);
      return () => clearTimeout(timer);
    }
  }, [phase]);

  const built = (def) => def === "built" && setPhase((p) => (p === "build" ? "scan" : p));
  const variant = phase === "rest" ? undefined : phase === "scatter" ? "scattered" : "built";
  const cls = ["qb", phase !== "rest" && "qb-live", phase === "scan" && "qb-scan", phase === "done" && "qb-done"]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cls}>
      <m.div
        className="cq-qrbox"
        onViewportEnter={enter}
        onViewportLeave={() => {
          away.current = true;
        }}
      >
        <div className="qb-code" role="img" aria-label={label}>
          <m.div className="qb-mods" initial={false} animate={variant}>
            {FINDER_PIECES.map((p) => (
              <m.span key={p.pos} className={`qb-finder qb-${p.pos}`} custom={p} variants={FLY} onAnimationComplete={p.last ? built : undefined} />
            ))}
            {CELLS.map((p, i) =>
              p ? (
                <m.span key={i} className="qb-sq" custom={p} variants={FLY} onAnimationComplete={p.last ? built : undefined} />
              ) : (
                <span key={i} />
              )
            )}
          </m.div>
        </div>
        <div className="cq-scanline" aria-hidden="true" onAnimationEnd={() => setPhase((p) => (p === "scan" ? "done" : p))} />
        <i className="cq-brk cq-tl" aria-hidden="true" />
        <i className="cq-brk cq-tr" aria-hidden="true" />
        <i className="cq-brk cq-bl" aria-hidden="true" />
        <i className="cq-brk cq-br" aria-hidden="true" />
      </m.div>
      <div className="cq-okrow">
        <span className="cq-ok" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12l5 5 9-10" />
          </svg>
          {pill}
        </span>
      </div>
    </div>
  );
}

export const QR_PIECE_COUNT = COUNT;
