// <PrintedTicket>: a kitchen ticket that prints as you scroll. The slip slides down out of a slot, then
// its lines (the items, the order number, "Preparing") appear one by one, all tied to scroll progress.
//
// Props:
//   progress  a 0–1 MotionValue to follow (for example a section's useScroll progress). Without it the
//             ticket follows its own position, from entering the screen to its middle.
//   className extra classes (the homepage shows one copy beside the steps on wide screens and one
//             after them on phones).
//   off       true shows the finished ticket, with no movement.
// Reduced motion, and the server render, show the finished ticket. Decorative: hidden from screen
// readers (the steps beside it say the same thing).
import { useEffect, useRef, useState } from "react";
import { m, useReducedMotion, useScroll, useTransform } from "motion/react";

const LINES = [
  ["1 × Masala chai", "₹40"],
  ["2 × Samosa", "₹60"],
  ["1 × Cold coffee", "₹90"],
];
const OUT_BY = 0.35; // the slip is fully out at this point of the progress
const STEP = 0.13; // then one line every STEP

function Line({ progress, at, live, className, children }) {
  const opacity = useTransform(progress, [at, at + 0.08], [0, 1]);
  const y = useTransform(progress, [at, at + 0.08], [6, 0]);
  return (
    <m.div className={className} style={live ? { opacity, y } : undefined}>
      {children}
    </m.div>
  );
}

export default function PrintedTicket({ progress, className = "", off = false }) {
  const ref = useRef(null);
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const own = useScroll({ target: ref, offset: ["start 90%", "center 50%"] });
  const p = progress || own.scrollYProgress;
  const paperY = useTransform(p, [0, OUT_BY], ["-101%", "0%"]);
  // Starting styles only after hydration (the page is prerendered and the CSP blocks style attributes).
  const live = mounted && !reduced && !off;

  return (
    <div ref={ref} className={`tk ${className}`} aria-hidden="true">
      <div className="tk-slot" />
      <div className="tk-mouth">
        <m.div className="tk-paper" style={live ? { y: paperY } : undefined}>
          <div className="tk-head">
            <span>CornerQR</span>
            <span>Table 7</span>
          </div>
          {LINES.map(([item, price], i) => (
            <Line key={item} progress={p} at={OUT_BY + i * STEP} live={live} className="tk-line">
              <span>{item}</span>
              <span>{price}</span>
            </Line>
          ))}
          <Line progress={p} at={OUT_BY + LINES.length * STEP} live={live} className="tk-num">
            Order #24
          </Line>
          <Line progress={p} at={OUT_BY + (LINES.length + 1) * STEP} live={live} className="tk-stampline">
            <span className="tk-stamp">Preparing</span>
          </Line>
        </m.div>
      </div>
    </div>
  );
}
