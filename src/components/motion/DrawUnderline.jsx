// <DrawUnderline>: a hand-drawn wavy line under a word, drawn in (pathLength 0 → 1, 0.6s, orange) when
// its heading reveals. It follows the "hidden" / "shown" state of the <Reveal> / <Item> around it, so it
// draws once, as the heading scrolls into view. On its own (no reveal around it), or with reduced motion,
// the line is simply there.
//
// Props: children (the word), delay (seconds after the heading appears, default 0.35),
// off (true renders the word with no line).
import { m, useReducedMotion } from "motion/react";

// One path, stretched to the word's width (preserveAspectRatio="none"); the stroke keeps its width.
const WAVE = "M2 8 C 14 2, 22 2, 34 7 S 56 12, 68 6 S 88 2, 98 6";

export default function DrawUnderline({ children, delay = 0.35, off = false }) {
  const reduced = useReducedMotion();
  if (off) return children;
  const variants = reduced
    ? undefined
    : {
        // Faded as well as undrawn: a zero-length path with round caps would still show as a dot.
        hidden: { pathLength: 0, opacity: 0, transition: { duration: 0 } },
        shown: { pathLength: 1, opacity: 1, transition: { delay, duration: 0.6, ease: "easeOut" } },
      };
  return (
    <span className="du">
      {children}
      <svg className="du-line" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <m.path d={WAVE} variants={variants} />
      </svg>
    </span>
  );
}
