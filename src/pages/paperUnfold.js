// Full-screen crumpled paper that opens out on scroll. A paper ball sits mid-screen; as you scroll it
// grows and flattens until it covers the whole screen, then the comparison appears printed on it.
// The paper is lit from tilted facets plus long fold lines, drawn once into two canvases
// (crumpled and nearly flat) that cross-fade as it opens.

const clamp01 = (v) => Math.max(0, Math.min(1, v));
// fast start, soft landing: paper snaps open, then settles
const ease = (t) => 1 - Math.pow(1 - t, 2.4);
const BASE = [246, 237, 221];
const JAG = 72; // points on the ball outline

function paint(w, h) {
  const make = () => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const heavy = make(), light = make();
  const hc = heavy.getContext("2d"), lc = light.getContext("2d");
  if (!hc || !lc) return { heavy, light };
  const hi = hc.createImageData(w, h), li = lc.createImageData(w, h);
  let seed = 5;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const M = Math.max(w, h);
  // facets: jittered-grid cells, each tilted a random way (two sizes)
  const octave = (cell, amp) => {
    const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
    const pts = new Float32Array(gw * gh * 4);
    for (let i = 0; i < gw * gh; i++) {
      const a = rnd() * 6.283, m = amp * (0.35 + rnd() * 0.65);
      pts[i * 4] = ((i % gw) - 1 + rnd()) * cell; pts[i * 4 + 1] = (((i / gw) | 0) - 1 + rnd()) * cell;
      pts[i * 4 + 2] = Math.cos(a) * m; pts[i * 4 + 3] = Math.sin(a) * m;
    }
    return { cell, gw, gh, pts };
  };
  const octs = [octave(130, 0.4), octave(50, 0.2)];
  const facet = (o, x, y, out) => {
    const cx = Math.floor(x / o.cell) + 1, cy = Math.floor(y / o.cell) + 1;
    let d1 = 1e9, d2 = 1e9, b = 0, b2 = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const gx = cx + i, gy = cy + j;
      if (gx < 0 || gy < 0 || gx >= o.gw || gy >= o.gh) continue;
      const k = (gy * o.gw + gx) * 4, dx = x - o.pts[k], dy = y - o.pts[k + 1], d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; b2 = b; d1 = d; b = k; } else if (d < d2) { d2 = d; b2 = k; }
    }
    const t = Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) / 1.2); // blend across the edge so creases aren't jagged
    out[0] += o.pts[b + 2] * (0.5 + 0.5 * t) + o.pts[b2 + 2] * (0.5 - 0.5 * t);
    out[1] += o.pts[b + 3] * (0.5 + 0.5 * t) + o.pts[b2 + 3] * (0.5 - 0.5 * t);
  };
  // long sharp folds on top
  const lines = [];
  for (let i = 0; i < 45; i++) {
    const ang = rnd() * Math.PI, nx = Math.cos(ang), ny = Math.sin(ang), px = rnd() * w, py = rnd() * h;
    lines.push({ nx, ny, o: nx * px + ny * py, tc: -ny * px + nx * py,
      a: 0.45 * (0.4 + rnd() * 0.6) * (rnd() < 0.5 ? -1 : 1), L: (0.08 + rnd() * 0.3) * M });
  }
  const lx = -0.5, ly = -0.62, lz = 0.6, ll = Math.hypot(lx, ly, lz), flat = lz / ll;
  const SH = [120, 88, 58], g = [0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      g[0] = 0; g[1] = 0;
      const wx = x + Math.sin(y * 0.021) * 9, wy = y + Math.sin(x * 0.019) * 9;
      facet(octs[0], wx, wy, g); facet(octs[1], wx, wy, g);
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i], d = l.nx * x + l.ny * y - l.o, s = d / (Math.abs(d) + 0.6);
        const t = (-l.ny * x + l.nx * y - l.tc) / l.L, f = Math.max(0, 1 - t * t);
        g[0] += l.a * f * s * l.nx; g[1] += l.a * f * s * l.ny;
      }
      const grain = (rnd() - 0.5) * 0.03, o = (y * w + x) * 4;
      for (let pass = 0; pass < 2; pass++) {
        const k = pass ? 0.12 : 1, img = pass ? li : hi;
        const nx = g[0] * k, ny = g[1] * k, n = Math.hypot(nx, ny, 1);
        const dd = (nx * lx + ny * ly + lz) / (n * ll);
        const v = (0.5 + 0.55 * Math.max(0, dd)) / (0.5 + 0.55 * flat) + grain;
        for (let c = 0; c < 3; c++) {
          let col = v <= 1 ? BASE[c] * v : BASE[c] + (255 - BASE[c]) * Math.min(1, (v - 1) * 5);
          if (v < 1) col = col * (1 - (1 - v) * 0.2) + SH[c] * (1 - v) * 0.2; // warm shadows, not grey
          img.data[o + c] = col;
        }
        img.data[o + 3] = 255;
      }
    }
  }
  hc.putImageData(hi, 0, 0); lc.putImageData(li, 0, 0);
  return { heavy, light };
}

export function mountPaperUnfold(section) {
  const sheet = section.querySelector(".pu-sheet");
  const heavyBox = section.querySelector(".pu-heavy");
  const lightBox = section.querySelector(".pu-light");
  const ballShade = section.querySelector(".pu-ballshade");
  const shadow = section.querySelector(".pu-shadow");
  const content = section.querySelector(".pu-content");
  const caption = section.querySelector(".pu-caption");
  // Without matchMedia or requestAnimationFrame, show the flat sheet as for reduced motion.
  const reduced =
    typeof window.matchMedia !== "function" ||
    typeof window.requestAnimationFrame !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Row index for the staggered ink, set here: the CSP blocks style attributes in the prerendered HTML.
  section.querySelectorAll(".pu-row:not(.pu-head)").forEach((row, i) => row.style.setProperty("--i", String(i)));

  // texture resolution follows the screen's shape, capped at ~260k pixels (about 200ms to draw, once).
  // Drawn only when the section is about two screens away, so it never slows the page load.
  let canvases = null;
  const draw = () => {
    if (canvases) return;
    const vw0 = window.innerWidth, vh0 = window.innerHeight;
    const k = Math.min(1, Math.sqrt(260000 / (vw0 * vh0)));
    canvases = paint(Math.round(vw0 * k), Math.round(vh0 * k));
    heavyBox.appendChild(canvases.heavy); lightBox.appendChild(canvases.light);
  };
  const io =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { io.disconnect(); draw(); } }, { rootMargin: "200% 0px" })
      : { observe() {}, disconnect() {} }; // no observer: plain cream sheet, no texture
  io.observe(section);

  if (reduced) { section.classList.add("pu-static"); return () => { io.disconnect(); }; }

  let seed = 3;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const jag = Array.from({ length: JAG }, () => 0.84 + rnd() * 0.3);
  // ragged edge offsets, smoothed over neighbours so it reads as a torn/folded edge and not a starburst
  const raw = Array.from({ length: JAG }, () => rnd() - 0.5);
  const torn = raw.map((_, i) => {
    const at = (d) => raw[(i + d + JAG) % JAG];
    return (at(-2) + 2 * at(-1) + 3 * at(0) + 2 * at(1) + at(2)) / 9 * 2;
  });

  let raf = 0, vw = 0, vh = 0, R = 0;
  const measure = () => {
    vw = window.innerWidth; vh = window.innerHeight; R = Math.min(vw, vh) * 0.19;
    ballShade.style.background =
      `radial-gradient(circle ${R * 1.15}px at ${vw / 2 + R * 0.25}px ${vh / 2 + R * 0.3}px, transparent 45%, rgba(70,44,24,.5) 100%)`;
  };
  const update = () => {
    raf = 0;
    const r = section.getBoundingClientRect();
    const span = r.height - vh;
    const p = span > 0 ? clamp01(-r.top / span) : 1;
    const e = ease(clamp01((p - 0.04) / 0.5));
    const cx = vw / 2, cy = vh / 2, hw = vw / 2 + 60, hh = vh / 2 + 60;
    const pts = [];
    for (let i = 0; i < JAG; i++) {
      const a = (i / JAG) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const br = R * jag[i];
      const rr = Math.min(hw / Math.max(Math.abs(c), 1e-6), hh / Math.max(Math.abs(s), 1e-6));
      // the edge stays ragged while it opens (like a sheet unfolding), then straightens out past the screen
      const rad = br + (rr - br) * e + torn[i] * R * 0.55 * Math.sin(Math.PI * Math.min(1, e * 1.05));
      pts.push(`${(cx + c * rad).toFixed(1)}px ${(cy + s * rad).toFixed(1)}px`);
    }
    sheet.style.clipPath = `polygon(${pts.join(",")})`;
    sheet.style.transform = `perspective(1000px) rotateX(${((1 - e) * 24).toFixed(2)}deg) rotateY(${((1 - e) * -18).toFixed(2)}deg) rotate(${((1 - e) * (-30 + 70 * p)).toFixed(2)}deg)`;
    // the whole crumpled sheet is squashed into the ball, so it is dense with creases, and grows as it opens
    const tex = `scale(${(0.34 + 0.66 * e).toFixed(3)}) rotate(${((1 - e) * -40).toFixed(2)}deg)`;
    heavyBox.style.transform = tex; lightBox.style.transform = tex;
    lightBox.style.opacity = clamp01((p - 0.22) / 0.26).toFixed(3);
    ballShade.style.opacity = (1 - e).toFixed(3);
    shadow.style.opacity = (1 - e).toFixed(3);
    shadow.style.transform = `translate(-50%,-50%) scale(${(1 + e * 2).toFixed(3)})`;
    caption.style.opacity = (1 - clamp01(p / 0.07)).toFixed(3);
    const c = clamp01((p - 0.5) / 0.12);
    content.style.opacity = c.toFixed(3);
    content.style.transform = `translateY(${((1 - c) * 18).toFixed(1)}px)`;
    section.classList.toggle("pu-inked", p > 0.6);
  };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
  const onResize = () => { measure(); onScroll(); };
  measure(); update();
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize);
  return () => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onResize);
    if (raf) cancelAnimationFrame(raf);
    io.disconnect();
    if (canvases) { canvases.heavy.remove(); canvases.light.remove(); }
  };
}
