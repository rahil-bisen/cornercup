// CornerQR intro: scattered QR squares fly in and snap into a QR code, a scan beam sweeps the whole
// screen, a green "Order received" pill pops, then the QR shrinks into the nav logo and the page shows.
// Plain canvas + requestAnimationFrame, no dependencies. About 2.3 seconds. Any tap or key skips ahead.
import { isLite } from "../lib/lite.js";

const N = 25; // modules per side
const FLY = 800; // all squares have landed by here (ms)
const BEAM_AT = 850;
const BEAM_MS = 500;
const PILL_AT = 1250;
const REVEAL_AT = 1750;
const REVEAL_MS = 500;
const END = REVEAL_AT + REVEAL_MS + 50;

const rand = (seed) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// A QR-looking pattern: three finder squares, an alignment square, timing lines, random data modules.
function buildModules() {
  const r = rand(7);
  const dark = Array.from({ length: N }, () => Array(N).fill(false));
  const fixed = Array.from({ length: N }, () => Array(N).fill(false));
  const finder = (ox, oy) => {
    for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) {
      const gx = ox + x, gy = oy + y;
      if (gx < 0 || gy < 0 || gx >= N || gy >= N) continue;
      fixed[gy][gx] = true;
      const m = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      dark[gy][gx] = x >= 0 && y >= 0 && x <= 6 && y <= 6 && (m === 3 || m <= 1);
    }
  };
  finder(0, 0); finder(N - 7, 0); finder(0, N - 7);
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
    const gx = N - 7 + x + 0, gy = N - 7 + y + 0;
    fixed[gy][gx] = true;
    dark[gy][gx] = Math.max(Math.abs(x), Math.abs(y)) !== 1;
  }
  for (let i = 8; i < N - 8; i++) {
    if (!fixed[6][i]) { fixed[6][i] = true; dark[6][i] = i % 2 === 0; }
    if (!fixed[i][6]) { fixed[i][6] = true; dark[i][6] = i % 2 === 0; }
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!fixed[y][x]) dark[y][x] = r() < 0.48;
  const mods = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (dark[y][x]) mods.push({ x, y });
  return mods;
}

const ease = {
  out: (t) => 1 - Math.pow(1 - t, 3),
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  quad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;

export function shouldPlayIntro() {
  try {
    if (typeof window === "undefined") return false;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    if (isLite()) return false;
    if (navigator.webdriver) return false;
    // Search engines and link previews get the page itself, never the cover.
    if (/bot|crawl|spider|slurp|mediapartners|facebookexternalhit|whatsapp/i.test(navigator.userAgent || "")) return false;
    if (window.location.pathname !== "/") return false;
    if (window.sessionStorage.getItem("cq_intro") === "1") return false;
  } catch (e) { /* storage blocked: still play */ }
  return true;
}

export function playIntro({ logoSelector = ".cq-logo svg", force = false, onDone } = {}) {
  if (!force && !shouldPlayIntro()) return { destroy() {}, skip() {} };

  const root = document.createElement("div");
  root.className = "cq-intro";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML =
    '<div class="cq-intro-bg"></div><canvas></canvas>' +
    '<div class="cq-intro-pill"><svg width="18" height="18" viewBox="0 0 18 18" fill="none"><circle cx="9" cy="9" r="9" fill="#fff" fill-opacity=".25"/><path d="M5 9.4l2.7 2.6L13 6.6" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>Order received</div>' +
    '<div class="cq-intro-skip">Tap to skip</div>';
  document.body.appendChild(root);
  document.body.classList.add("cq-intro-on");
  const canvas = root.querySelector("canvas");
  const pill = root.querySelector(".cq-intro-pill");
  const ctx = canvas.getContext("2d");

  const mods = buildModules();
  const rr = rand(21);
  const parts = mods.map((m) => ({
    m, ang: rr() * Math.PI * 2, dist: 0.55 + rr() * 0.6, delay: rr() * 300, spin: (rr() - 0.5) * 6, hue: rr(),
  }));

  let vw = 0, vh = 0, S = 0, cx = 0, cy = 0, dpr = 1, logo = null;
  const size = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    vw = window.innerWidth; vh = window.innerHeight;
    canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    S = Math.max(180, Math.min(340, Math.min(vw, vh) * 0.55));
    cx = vw / 2; cy = vh / 2 - 22;
    pill.style.top = cy + S / 2 + 26 + "px";
  };
  size();
  window.addEventListener("resize", size);

  let offset = 0, raf = 0, done = false, pillShown = false, t0 = performance.now();
  const skip = () => { const t = performance.now() - t0 + offset; if (t < REVEAL_AT) offset += REVEAL_AT - t; };
  const onKey = () => skip();
  window.addEventListener("pointerdown", skip);
  window.addEventListener("keydown", onKey);

  const finish = (seen = true) => {
    if (done) return; done = true;
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", size);
    window.removeEventListener("pointerdown", skip);
    window.removeEventListener("keydown", onKey);
    root.remove();
    document.body.classList.remove("cq-intro-on");
    if (seen) { try { window.sessionStorage.setItem("cq_intro", "1"); } catch (e) { /* ignore */ } }
    if (onDone) onDone();
  };

  const frame = (now) => {
    const t = now - t0 + offset;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    const cell = S / N;
    const rv = clamp01((t - REVEAL_AT) / REVEAL_MS);
    if (rv > 0 && !root.classList.contains("out")) {
      root.classList.add("out");
      const el = document.querySelector(logoSelector);
      if (el) { const b = el.getBoundingClientRect(); if (b.width) logo = { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width }; }
    }
    const re = ease.inOut(rv);
    // the QR group moves and scales toward the nav logo during the reveal
    const gx = logo ? lerp(cx, logo.x, re) : cx;
    const gy = logo ? lerp(cy, logo.y, re) : cy;
    const gs = logo ? lerp(1, logo.w / S, re) : lerp(1, 0.6, re);
    const galpha = logo ? 1 - clamp01((rv - 0.8) / 0.2) : 1 - re;

    const beamT = clamp01((t - BEAM_AT) / BEAM_MS);
    const beamY = ease.quad(beamT) * (vh + 80) - 40;

    for (const p of parts) {
      const f = ease.out(clamp01((t - p.delay) / 500));
      const tx = (p.m.x - N / 2 + 0.5) * cell, ty = (p.m.y - N / 2 + 0.5) * cell;
      const far = Math.max(vw, vh) * p.dist;
      const sx = Math.cos(p.ang) * far, sy = Math.sin(p.ang) * far;
      const x = lerp(sx, tx, f), y = lerp(sy, ty, f);
      const rot = p.spin * (1 - f);
      const a = clamp01(f * 4) * galpha;
      if (a <= 0) continue;
      // squares that the beam has just crossed glow orange/amber, then settle to cream
      const wx = gx + x * gs, wy = gy + y * gs;
      const near = beamT > 0 && beamT < 1 ? 1 - clamp01(Math.abs(wy - beamY) / 70) : 0;
      const side = cell * 0.84 * gs;
      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(rot);
      ctx.globalAlpha = a;
      ctx.fillStyle = near > 0.05 ? (p.hue > 0.5 ? "#ffb25a" : "#ff8a3d") : "#fbf3e8";
      const s = side * (1 + near * 0.18);
      ctx.fillRect(-s / 2, -s / 2, s, s);
      ctx.restore();
    }

    if (beamT > 0 && beamT < 1) {
      const g = ctx.createLinearGradient(0, beamY - 70, 0, beamY + 6);
      g.addColorStop(0, "rgba(255,138,61,0)"); g.addColorStop(1, "rgba(255,138,61,.34)");
      ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(0, beamY - 70, vw, 76);
      ctx.fillStyle = "#ffd9b0"; ctx.fillRect(0, beamY, vw, 3);
    }

    if (t >= PILL_AT && !pillShown) { pillShown = true; pill.classList.add("on"); }

    if (t >= END) { finish(true); return; }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  // destroy() is for React cleanup (StrictMode, unmount): it must not mark the intro as seen.
  return { skip, destroy: () => finish(false) };
}
