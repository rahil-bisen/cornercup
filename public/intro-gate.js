// Runs before the prerendered homepage first paints: covers it until the intro (src/pages/intro.js) takes
// over, so the page doesn't flash first. A file because the CSP blocks inline scripts. The conditions
// mirror shouldPlayIntro() (which also skips lite mode); if storage is blocked there is no cover.
try {
  // Lite mode (mirrors src/lib/lite.js): weak phone or slow network. Set here, before the first paint.
  var net = navigator.connection || {};
  var lite = matchMedia("(prefers-reduced-motion: reduce)").matches || net.saveData ||
    /^(slow-2g|2g|3g)$/.test(net.effectiveType || "") ||
    (navigator.deviceMemory > 0 && navigator.deviceMemory <= 2) ||
    (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4);
  if (lite) document.documentElement.classList.add("lite");
  if (
    !lite &&
    location.pathname === "/" &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !navigator.webdriver &&
    !/bot|crawl|spider|slurp|mediapartners|facebookexternalhit|whatsapp/i.test(navigator.userAgent || "") &&
    sessionStorage.getItem("cq_intro") !== "1"
  ) document.documentElement.classList.add("cq-intro-wait");
} catch (e) { /* no cover */ }
