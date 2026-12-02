// Odometer-style text: each character that changes slides in (up when the value grows, down when it
// shrinks); characters that stay the same don't move. The text itself is plain, so it reads and copies
// as normal. Nothing moves on first render, before Motion has loaded, or with reduced motion.
import { useEffect, useRef } from "react";
import { m, useReducedMotion } from "motion/react";
import { useMotionReady } from "../../lib/motionRoot.jsx";

const ROLL = { duration: 0.25, ease: [0.2, 0.8, 0.3, 1] };

export default function Roll({ value, text = String(value), className }) {
  const ready = useMotionReady();
  const reduce = useReducedMotion();
  const last = useRef({ value, dir: 1 });
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);
  if (value !== last.current.value) last.current = { value, dir: value > last.current.value ? 1 : -1 };
  const animate = ready && mounted.current && !reduce;
  const chars = [...text];
  return (
    <span className={className ? `roll ${className}` : "roll"}>
      {chars.map((ch, i) => {
        // Keyed by position from the right, so "9" → "10" keeps the units column in place.
        const key = `${chars.length - i}:${ch}`;
        return /\d/.test(ch) ? (
          <span key={`${chars.length - i}`} className="roll-col">
            <m.span
              key={key}
              className="roll-d"
              initial={animate ? { y: `${last.current.dir * 100}%`, opacity: 0 } : false}
              animate={{ y: 0, opacity: 1 }}
              transition={ROLL}
            >
              {ch}
            </m.span>
          </span>
        ) : (
          <span key={key}>{ch}</span>
        );
      })}
    </span>
  );
}
