// <FlipNumber>: an order number that flips in like a departure board (rotateX with perspective), each
// character 40ms after the one before, on the order's first appearance only. Re-renders never flip it.
//
// Props:
//   value    the number as shown ("#24", "23")
//   flipKey  identifies the order: a key that has flipped once never flips again in this page (so a
//            board that remounts, on a tab switch, does not flip old orders). Without it, it flips on mount.
//   whole    flip the number as one piece, once (the owner board), instead of character by character
//   stagger  seconds between characters (default 0.04)
//   off      true shows the number with no flip
// The characters are plain inline spans, so the text reads (and copies) as one number. Reduced motion:
// no flip (MotionConfig drops the rotation). The flip waits for Motion's features (useMotionReady), so the number can never be left turned away.
import { useEffect, useState } from "react";
import { m } from "motion/react";
import { useMotionReady } from "../../lib/motionRoot.jsx";

const seen = new Set();
const FLAT = { rotateX: -90, opacity: 0 };
const UP = { rotateX: 0, opacity: 1 };

export default function FlipNumber({ value, flipKey, whole = false, stagger = 0.04, off = false, className = "" }) {
  const ready = useMotionReady();
  // Decided once, when the number first mounts.
  const [flip] = useState(() => !off && (flipKey == null || !seen.has(flipKey)));
  useEffect(() => {
    if (flipKey != null) seen.add(flipKey);
  }, [flipKey]);
  const text = String(value);
  const enter = (i) =>
    flip && ready
      ? { initial: FLAT, animate: UP, transition: { type: "spring", visualDuration: 0.4, bounce: 0.3, delay: i * stagger } }
      : {};

  return (
    <span className={`flip ${className}`}>
      <span className="flip-chars">
        {whole ? (
          <m.span className="flip-ch" {...enter(0)}>
            {text}
          </m.span>
        ) : (
          text.split("").map((ch, i) => (
            <m.span key={i} className="flip-ch" {...enter(i)}>
              {ch === " " ? " " : ch}
            </m.span>
          ))
        )}
      </span>
    </span>
  );
}
