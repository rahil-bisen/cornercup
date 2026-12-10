// Motion helpers for the marketing pages only (they load with the homepage chunk, never with the
// guest ordering screens).
//
// The homepage is prerendered (scripts/prerender.mjs) and the CSP blocks style attributes in served
// HTML, so nothing here may render a starting style on the server: a reveal starts with no animation
// props, and only after hydration are the elements still below the fold hidden, ready to rise in when
// they are scrolled to. Whatever is already on screen when the page opens never blinks out.
import { createElement, forwardRef, useEffect, useRef, useState } from "react";
import { m, stagger, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import { SPRING, useMotionReady } from "../lib/motionRoot.jsx";

const VIEWPORT = { once: true, margin: "0px 0px -12% 0px" };
const HIDE_NOW = { duration: 0 };

export const ITEM = {
  hidden: { opacity: 0, y: 28, transition: HIDE_NOW },
  shown: { opacity: 1, y: 0, transition: SPRING },
};
const GROUP = {
  hidden: { transition: HIDE_NOW },
  shown: { transition: { delayChildren: stagger(0.06) } },
};

export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

// True once, after hydration, when the element starts below the fold.
function useStartsBelowFold(ref) {
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight) setBelow(true);
  }, [ref]);
  return below;
}

// A block that rises in when scrolled into view. `group` staggers its <Item> children instead, in
// document order (left to right, then the next row).
export function Reveal({ as = "div", group = false, children, ...rest }) {
  const ref = useRef(null);
  const below = useStartsBelowFold(ref);
  return createElement(
    m[as],
    {
      ref,
      initial: false,
      animate: below ? "hidden" : undefined,
      whileInView: "shown",
      viewport: VIEWPORT,
      variants: group ? GROUP : ITEM,
      ...rest,
    },
    children
  );
}

// A child of <Reveal group>: it follows the group's state.
// Forwards its ref so a caller can measure the element (the soda fill stops above the "Get started" line).
export const Item = forwardRef(function Item({ as = "div", children, ...rest }, ref) {
  return createElement(m[as], { ref, variants: ITEM, ...rest }, children);
});

export function useFinePointer() {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    setFine(typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  }, []);
  return fine;
}

// Counts up to `to` when scrolled into view. The server renders the final figure, so the number is right
// without JavaScript and for search engines; only a figure that starts below the fold counts up.
export function CountUp({ to, prefix = "", suffix = "", className }) {
  const ref = useRef(null);
  const below = useStartsBelowFold(ref);
  const reduced = useReducedMotion();
  const ready = useMotionReady();
  const value = useSpring(to, { visualDuration: 1.1, bounce: 0, restDelta: 0.5 });
  const text = useTransform(() => `${prefix}${Math.round(value.get()).toLocaleString("en-IN")}${suffix}`);
  useEffect(() => {
    if (below && ready && !reduced) value.jump(0);
  }, [below, ready, reduced, value]);
  return (
    <m.span ref={ref} className={className} viewport={VIEWPORT} onViewportEnter={() => value.set(to)}>
      {text}
    </m.span>
  );
}

// A gentle pull towards the pointer, at most `max` px, for desktop mice only. Spread the result onto an
// m element; it lifts by `lift` px while hovered, so the element's own hover leaves `y` alone.
export function useMagnetic({ max = 8, lift = 2 } = {}) {
  const fine = useFinePointer();
  const reduced = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 300, damping: 20 });
  const sy = useSpring(y, { stiffness: 300, damping: 20 });
  if (!fine || reduced) return {};
  const clamp = (v) => Math.max(-max, Math.min(max, v));
  return {
    style: { x: sx, y: sy },
    onPointerMove: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      x.set(clamp((e.clientX - (r.left + r.width / 2)) * 0.3));
      y.set(clamp((e.clientY - (r.top + r.height / 2)) * 0.3) - lift);
    },
    onPointerLeave: () => {
      x.set(0);
      y.set(0);
    },
  };
}
