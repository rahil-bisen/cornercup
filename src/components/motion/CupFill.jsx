// <CupFill>: a small cup whose amber level rises with the order: new 25%, preparing 60%, ready 100%.
// Served adds a check that draws itself in. One SVG per order; the level is a scaleY on the fill layer,
// clipped to the inside of the cup.
//
// Props: status ("new" | "preparing" | "ready" | "served"; anything else renders nothing),
// size (px, default 40), off (true: the level is set with no movement).
// Reduced motion: the level is set at once (MotionConfig drops transform animation) and the check is
// simply there. The rise from empty waits for Motion's features, so the level is never left at zero.
import { useId } from "react";
import { m, useReducedMotion } from "motion/react";
import { useMotionReady } from "../../lib/motionRoot.jsx";

const LEVEL = { new: 0.25, preparing: 0.6, ready: 1, served: 1 };
const INSIDE = "M10 15H38L35.2 37.6Q34.7 41 31.4 41H16.6Q13.3 41 12.8 37.6Z";
const HANDLE = "M38 19.5h2.5a5 5 0 0 1 0 10h-3.8";
const RISE = { type: "spring", visualDuration: 0.9, bounce: 0.12 };

export default function CupFill({ status, size = 40, off = false, className = "" }) {
  const ready = useMotionReady();
  const reduced = useReducedMotion();
  const clip = `cup${useId().replace(/:/g, "")}`;
  const level = LEVEL[status];
  if (level == null) return null;
  const moving = ready && !off;

  return (
    <svg className={`cup ${className}`} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={clip}>
          <path d={INSIDE} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <m.rect
          className="cup-fill"
          x="9"
          y="14"
          width="30"
          height="28"
          initial={moving ? { scaleY: 0 } : false}
          animate={{ scaleY: level }}
          transition={off ? { duration: 0 } : RISE}
          style={{ originY: 1 }}
        />
      </g>
      <path className="cup-line" d={INSIDE} />
      <path className="cup-line" d={HANDLE} />
      {status === "served" && (
        <m.path
          className="cup-check"
          d="M17 27.5l4.8 4.8 9.2-10"
          initial={moving && !reduced ? { pathLength: 0, opacity: 0 } : false}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.45, delay: 0.2, ease: "easeOut" }}
        />
      )}
    </svg>
  );
}
