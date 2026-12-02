// One Motion setup for the whole app. The `m` components render straight away; their animation features
// (src/lib/motionFeatures.js) download after the page is up, so they never delay the first paint.
// reducedMotion="user": people who ask their device for less motion get no movement, only fades.
import { LazyMotion, MotionConfig } from "motion/react";

const loadFeatures = () => import("./motionFeatures.js").then((mod) => mod.default);

export function MotionRoot({ children }) {
  return (
    <LazyMotion features={loadFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}

// The springs every screen shares, so the whole product moves the same way.
export const SPRING = { type: "spring", visualDuration: 0.45, bounce: 0.15 };
export const SNAPPY = { type: "spring", visualDuration: 0.25, bounce: 0.3 };
