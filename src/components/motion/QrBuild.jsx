// <QrBuild>: the hero card's QR code, which builds itself. Its squares start scattered (up to 60px off,
// turned, transparent) and fly into the grid on a spring, 10ms apart, from the centre out; then the scan
// beam runs once and the "Order received" pill pops. It replays only after the card has been fully out
// of view and comes back.
//
// Props: pill (the pill's text), label (the code's accessible name), off (true: no intro, just the code).
//
// The page is prerendered and the CSP blocks style attributes, so the server renders the finished code.
// CSS (home.css, .qb) keeps the squares hidden for the first moments and shows them by itself at 2.4s
// if this never takes over; reduced motion shows the finished code and pill at once.
import { useEffect, useRef, useState } from "react";
import { m, stagger, useReducedMotion } from "motion/react";
import { useMotionReady } from "../../lib/motionRoot.jsx";

const CELL = 8;
const ORIGIN = 16; // 21 cells × 8 = 168, centred in the 200 × 200 card
const N = 21;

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

const FINDERS = [
  [0, 0],
  [N - 7, 0],
  [0, N - 7],
];
const inFinderZone = (c, r) => FINDERS.some(([fc, fr]) => c >= fc - 1 && c <= fc + 7 && r >= fr - 1 && r <= fr + 7);

function buildPattern() {
  const rand = random(24);
  const scatter = () => ({ dx: (rand() * 2 - 1) * 60, dy: (rand() * 2 - 1) * 60, r: (rand() * 2 - 1) * 90 });
  const squares = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (inFinderZone(c, r) || rand() > 0.42) continue;
      squares.push({ x: ORIGIN + c * CELL, y: ORIGIN + r * CELL, ...scatter() });
    }
  }
  // Built from the centre out.
  const mid = ORIGIN + (N * CELL) / 2;
  squares.sort((a, b) => Math.hypot(a.x - mid, a.y - mid) - Math.hypot(b.x - mid, b.y - mid));
  const finders = FINDERS.map(([c, r]) => ({ x: ORIGIN + c * CELL, y: ORIGIN + r * CELL, ...scatter() }));
  return { squares, finders };
}

const { squares: SQUARES, finders: FINDER_SPOTS } = buildPattern();

const FLY = {
  scattered: (p) => ({ x: p.dx, y: p.dy, rotate: p.r, opacity: 0, transition: { duration: 0 } }),
  built: { x: 0, y: 0, rotate: 0, opacity: 1, transition: { type: "spring", visualDuration: 0.4, bounce: 0.25 } },
};
const GROUP = {
  scattered: { transition: { duration: 0 } },
  built: { transition: { delayChildren: stagger(0.01) } },
};

export default function QrBuild({ pill = "Order received", label = "Illustration of a QR code", off = false }) {
  const ready = useMotionReady();
  const reduced = useReducedMotion();
  const live = ready && !reduced && !off;
  // rest (as rendered) → scatter → build → scan → done
  const [phase, setPhase] = useState("rest");
  const away = useRef(true); // fully out of view since the last build

  const enter = () => {
    if (!live || !away.current) return;
    away.current = false;
    // Already on screen when the page opened and the squares showed (late scripts): leave them be.
    if (phase === "rest" && performance.now() > 2300 && window.scrollY < 10) return setPhase("done");
    setPhase("scatter");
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
        <svg viewBox="0 0 200 200" role="img" aria-label={label}>
          <rect width="200" height="200" rx="14" fill="#fff" />
          <m.g
            className="qb-mods"
            initial={false}
            animate={variant}
            variants={GROUP}
            onAnimationComplete={(def) => def === "built" && setPhase((p) => (p === "build" ? "scan" : p))}
          >
            {FINDER_SPOTS.map((p) => (
              <m.g key={`f${p.x}-${p.y}`} custom={p} variants={FLY}>
                <rect x={p.x} y={p.y} width="56" height="56" rx="6" fill="#241711" />
                <rect x={p.x + 8} y={p.y + 8} width="40" height="40" rx="3" fill="#fff" />
                <rect x={p.x + 16} y={p.y + 16} width="24" height="24" rx="2" fill="#241711" />
              </m.g>
            ))}
            {SQUARES.map((p) => (
              <m.rect key={`${p.x}-${p.y}`} x={p.x} y={p.y} width="7" height="7" rx="1.2" fill="#241711" custom={p} variants={FLY} />
            ))}
          </m.g>
        </svg>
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

export const QR_SQUARE_COUNT = SQUARES.length + FINDER_SPOTS.length;
