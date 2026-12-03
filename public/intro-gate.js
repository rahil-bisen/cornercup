// Runs before the prerendered homepage first paints: covers it until the intro (src/pages/intro.js) takes
// over, so the page doesn't flash first. A file because the CSP blocks inline scripts. The conditions
// mirror shouldPlayIntro(); if storage is blocked there is no cover.
try {
  if (
    location.pathname === "/" &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches &&
    !navigator.webdriver &&
    !/bot|crawl|spider|slurp|mediapartners|facebookexternalhit|whatsapp/i.test(navigator.userAgent || "") &&
    sessionStorage.getItem("cq_intro") !== "1"
  ) document.documentElement.classList.add("cq-intro-wait");
} catch (e) { /* no cover */ }
