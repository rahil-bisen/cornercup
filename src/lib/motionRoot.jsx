// One Motion setup for the whole app. The `m` components render straight away; their animation features
// (src/lib/motionFeatures.js) download after the page is up, so they never delay the first paint.
// reducedMotion="user": people who ask their device for less motion get no movement, only fades.
import { useSyncExternalStore } from "react";
import { LazyMotion, MotionConfig } from "motion/react";

let ready = false;
const listeners = new Set();

const loadFeatures = () =>
  import("./motionFeatures.js").then((mod) => {
    ready = true;
    listeners.forEach((listener) => listener());
    return mod.default;
  });

export function MotionRoot({ children }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}

// True once the animation features have loaded. Until then a Motion `initial` state would stay put
// (an element starting at opacity 0 would stay invisible, and for good if the chunk never arrives on a
// bad connection), so every entrance asks this first and, while it is false, simply appears.
// Exits need no guard: without the features, AnimatePresence removes the element at once.
export function useMotionReady() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ready,
    () => false
  );
}

// Spread onto an m element: the entrance when Motion is ready, nothing (shown as is) before.
export function useEnter(initial, animate) {
  return useMotionReady() ? { initial, animate } : {};
}

// The springs every screen shares, so the whole product moves the same way.
export const SPRING = { type: "spring", visualDuration: 0.45, bounce: 0.15 };
export const SNAPPY = { type: "spring", visualDuration: 0.25, bounce: 0.3 };
