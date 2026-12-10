// "Lite mode" for weak phones and slow connections: animations become still, canvas effects draw one
// frame or none, and nothing runs an animation loop. Decided once per page load.
// public/intro-gate.js repeats these checks (it runs before the app); keep the two in step.

const SLOW_NETWORKS = new Set(["slow-2g", "2g", "3g"]);

export function detectLite(win) {
  if (!win) return false;
  const nav = win.navigator || {};
  const net = nav.connection || {};
  const reduced = typeof win.matchMedia === "function" && win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return Boolean(
    reduced ||
      net.saveData ||
      SLOW_NETWORKS.has(net.effectiveType) ||
      (nav.deviceMemory > 0 && nav.deviceMemory <= 2) ||
      (nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 4)
  );
}

let lite;
export function isLite() {
  if (lite === undefined) lite = typeof window !== "undefined" && detectLite(window);
  return lite;
}
