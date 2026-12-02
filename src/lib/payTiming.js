// Timing marks for the pay flow (tap → session → app opens → back → paid). Off unless this browser
// has localStorage "cq_pay_timing" set to "1"; then each mark is printed to the console and kept in
// window.__payMarks. Nothing is sent anywhere.
let start = 0;

function enabled() {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem("cq_pay_timing") === "1";
  } catch {
    return false;
  }
}

export function payMark(name) {
  if (!enabled()) return;
  const now = performance.now();
  if (name === "tap" || !start) start = now;
  const ms = Math.round(now - start);
  (window.__payMarks = window.__payMarks || []).push([name, ms]);
  console.info(`[pay] ${name} +${ms} ms`);
}
