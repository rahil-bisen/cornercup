// Scroll story: a QR code assembles from 3D cubes, a beam scans it, and the same cubes regroup into a
// steaming kulhad of chai. Plain canvas 2D (no 3D library), loaded only when the section is near.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const seg = (p, a, b) => clamp01((p - a) / (b - a));
const eo = (t) => 1 - Math.pow(1 - t, 3);
const io = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const back = (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const N = 25; // QR is N x N modules
const CS = 1.55, SH = 3, SP = 1.15; // cup scale, vertical shift, cube spacing (QR grid units)
const INK = [34, 22, 19], TC = [194, 65, 12], GLOW = [255, 128, 52];
const CLAY = [176, 92, 52], CHAI = [226, 170, 96], RIM = [128, 62, 34], STEAM = [236, 224, 210];

// Pure: builds the cubes, the cup they become, and which cubes turn into steam. Exported for the test.
export function buildScene() {
  let seed = 11;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  let cells = [];
  const finder = (x0, y0) => {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      const ring = x === 0 || y === 0 || x === 6 || y === 6, core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
      if (ring || core) cells.push({ x: x0 + x, y: y0 + y, k: core ? 1 : 0 });
    }
  };
  finder(0, 0); finder(N - 7, 0); finder(0, N - 7);
  const inFinder = (x, y) => (x < 8 && y < 8) || (x > N - 9 && y < 8) || (x < 8 && y > N - 9);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (inFinder(x, y)) continue;
    const timing = (y === 6 || x === 6) && (x + y) % 2 === 0;
    if (timing || rnd() > 0.5) cells.push({ x, y, k: 0 });
  }
  for (let ay = -2; ay <= 2; ay++) for (let ax = -2; ax <= 2; ax++) {
    const edge = Math.max(Math.abs(ax), Math.abs(ay)) === 2, mid = ax === 0 && ay === 0;
    cells = cells.filter((c) => !(c.x === N - 9 + ax && c.y === N - 9 + ay));
    if (edge || mid) cells.push({ x: N - 9 + ax, y: N - 9 + ay, k: mid ? 1 : 0 });
  }
  const M = cells.length;
  const cubes = cells.map((c) => {
    const th = rnd() * 6.283, ph = Math.acos(2 * rnd() - 1), R = 11 + rnd() * 9;
    return {
      tx: c.x - (N - 1) / 2, ty: c.y - (N - 1) / 2, k: c.k,
      sx: Math.sin(ph) * Math.cos(th) * R * 1.5, sy: Math.sin(ph) * Math.sin(th) * R * 0.9, sz: Math.cos(ph) * R * 0.8 - 4,
      r0x: (rnd() - 0.5) * 9, r0y: (rnd() - 0.5) * 9, r0z: (rnd() - 0.5) * 9, d: rnd() * 0.5, cup: null, steam: -1, d2: 0,
    };
  });
  // kulhad: tapered clay cup full of chai, as target positions in the same units as the QR grid
  const cup = [];
  const L = 9, y0 = -5.2, y1 = 5.2;
  for (let j = 0; j < L; j++) {
    const t = j / (L - 1), r = 5.2 - 2 * t, n = Math.round(6.283 * r / SP);
    for (let q = 0; q < n; q++) {
      const a = (q + (j % 2) * 0.5) / n * 6.283;
      cup.push({ x: Math.cos(a) * r * CS, y: (y0 + (y1 - y0) * t) * CS + SH, z: Math.sin(a) * r * CS, k: j === 0 ? 2 : 0, a });
    }
  }
  for (let rr = 0; rr <= 4.7; rr += SP) {
    const n = rr ? Math.round(6.283 * rr / SP) : 1;
    for (let q = 0; q < n; q++) {
      const a = q / n * 6.283;
      cup.push({ x: Math.cos(a) * rr * CS, y: -4.4 * CS + SH, z: Math.sin(a) * rr * CS, k: 1, a });
    }
  }
  cup.sort((a, b) => (Math.abs(a.y - b.y) > 0.01 ? a.y - b.y : a.a - b.a));
  const K = Math.min(cup.length, M);
  cup.length = K;
  const idx = cubes.map((_, i) => i);
  for (let i = M - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  const steamIdx = idx.slice(0, M - K), cupIdx = idx.slice(M - K);
  cupIdx.sort((a, b) => cubes[a].ty - cubes[b].ty || cubes[a].tx - cubes[b].tx);
  cupIdx.forEach((ci, r) => { cubes[ci].cup = cup[r]; cubes[ci].d2 = r / K * 0.4; });
  steamIdx.forEach((ci, r) => { cubes[ci].steam = r; cubes[ci].d2 = 0.3 + rnd() * 0.15; });
  return { cubes, M, K };
}

const V = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const F = [[4, 5, 6, 7, 0, 0, 1], [0, 1, 2, 3, 0, 0, -1], [1, 2, 6, 5, 1, 0, 0], [0, 3, 7, 4, -1, 0, 0], [3, 2, 6, 7, 0, 1, 0], [0, 1, 5, 4, 0, -1, 0]];
let LX = -0.45, LY = -0.7, LZ = 0.55;
{ const l = Math.hypot(LX, LY, LZ); LX /= l; LY /= l; LZ /= l; }
const FOC = 46;
const CHIPS = [[380, -210], [400, 150], [40, 300]]; // chip offsets from the cup centre (desktop px)

export function mountQrCup(section, { still = false } = {}) {
  if (typeof window.matchMedia !== "function") return () => {};
  const $ = (s) => section.querySelector(s);
  const $$ = (s) => Array.from(section.querySelectorAll(s));
  const stick = $(".qc-stick"), cv = $(".qc-canvas"), ctx = cv.getContext("2d");
  const t0 = $(".qc-t0"), t1 = $(".qc-t1"), t2 = $(".qc-t2"), cta = $(".qc-cta"), hint = $(".qc-hint"), bar = $(".qc-bar i");
  const photos = $$(".qc-ph"), chips = $$(".qc-chip"), fls = [...photos, ...chips];
  const reduced = still || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!ctx) { section.classList.add("qc-static"); return () => {}; }
  const { cubes, M } = buildScene();

  let W = 0, H = 0, DPR = 1, SC = 1, TM = 0, sizes = [];
  const measure = () => {
    const r = stick.getBoundingClientRect();
    W = r.width; H = r.height;
    // Sharpness costs fill rate on weak phones: at most 1.5x, and 1x on phone-sized screens.
    DPR = Math.min(window.devicePixelRatio || 1, W < 820 ? 1 : 1.5);
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    SC = Math.min(W * (W < 820 ? 0.74 : 0.5), H * (W < 820 ? 0.4 : 0.62)) / N;
    sizes = fls.map((el) => [el.offsetWidth, el.offsetHeight]);
  };
  const steamPos = (i) => {
    const u = (TM * 0.2 + i * 0.173) % 1;
    return { x: Math.sin(u * 7 + i * 1.7) * 1.7 * (0.4 + u), y: -4.4 * CS + SH - u * 9, z: Math.cos(u * 6 + i) * 1.5, u };
  };

  const render = (p) => {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
    const mob = W < 820, cx = W / 2 + (mob ? 0 : W * 0.1), cy = H / 2 + (mob ? H * 0.13 : 0);
    const asm = p / 0.34, m = seg(p, 0.5, 0.78);
    const wig = Math.sin(p * 5) * 0.42, ryG = wig * (1 - m) + m * (p * 7 + TM * 0.4), rxG = -0.3 * (1 - m) - 0.4 * m;
    const beam = seg(p, 0.38, 0.52), beamY = -13 + beam * 26;
    const cyG = Math.cos(ryG), syG = Math.sin(ryG), cxG = Math.cos(rxG), sxG = Math.sin(rxG);
    const draw = [];
    for (let i = 0; i < M; i++) {
      const c = cubes[i], e = clamp01((asm - c.d) / 0.6), t = back(e);
      let x = c.sx + (c.tx - c.sx) * t, y = c.sy + (c.ty - c.sy) * t, z = c.sz * (1 - t);
      let rx = c.r0x * (1 - e), ry = c.r0y * (1 - e);
      const rz = c.r0z * (1 - e);
      let s = 0.43, al = 1, gl = beam > 0 && beam < 1 ? clamp01(1 - Math.abs(c.ty - beamY) / 2.4) : 0;
      let col = c.k ? TC : INK;
      if (m > 0) {
        const e2 = io(clamp01((m - c.d2) / 0.55)), sw = Math.sin(e2 * Math.PI);
        let tg, tc, ts;
        if (c.cup) { tg = c.cup; tc = tg.k === 1 ? CHAI : tg.k === 2 ? RIM : CLAY; ts = 0.93; }
        else { tg = steamPos(c.steam); tc = STEAM; ts = 0.55 * (1 - 0.55 * tg.u); al = 1 + (Math.pow(Math.sin(tg.u * Math.PI), 0.7) * 0.62 - 1) * e2; }
        x += (tg.x - x) * e2; y += (tg.y - y) * e2 - sw * 3; z += (tg.z - z) * e2 + sw * 4;
        s += (ts - s) * e2; col = mix(col, tc, e2); gl *= 1 - e2;
        rx += sw * c.r0x * 0.3; ry += sw * c.r0y * 0.3;
      }
      col = mix(col, GLOW, gl);
      const a = Math.cos(rx), b = Math.sin(rx), cc = Math.cos(ry), dY = Math.sin(ry), ee = Math.cos(rz), f = Math.sin(rz);
      const R = [ee * cc, ee * dY * b - f * a, ee * dY * a + f * b, f * cc, f * dY * b + ee * a, f * dY * a - ee * b, -dY, cc * b, cc * a];
      const P = []; let zs = 0;
      for (let v = 0; v < 8; v++) {
        const vx = V[v][0] * s, vy = V[v][1] * s, vz = V[v][2] * s;
        const lx = R[0] * vx + R[1] * vy + R[2] * vz + x, ly = R[3] * vx + R[4] * vy + R[5] * vz + y, lz = R[6] * vx + R[7] * vy + R[8] * vz + z;
        const gx = cyG * lx + syG * lz, g0 = -syG * lx + cyG * lz, gy = cxG * ly - sxG * g0, gz = sxG * ly + cxG * g0;
        const k = FOC / (FOC - gz);
        P.push([cx + gx * SC * k, cy + gy * SC * k]); zs += gz;
      }
      draw.push({ P, z: zs / 8, col, R, gl, al });
    }
    draw.sort((a, b) => a.z - b.z);
    for (const d of draw) {
      for (let fi = 0; fi < 6; fi++) {
        const fc = F[fi], nx = fc[4], ny = fc[5], nz = fc[6], R = d.R;
        const wx = R[0] * nx + R[1] * ny + R[2] * nz, wy = R[3] * nx + R[4] * ny + R[5] * nz, wz = R[6] * nx + R[7] * ny + R[8] * nz;
        const g1 = -syG * wx + cyG * wz, gx2 = cyG * wx + syG * wz, gy2 = cxG * wy - sxG * g1, gz2 = sxG * wy + cxG * g1;
        if (gz2 <= 0) continue;
        const br = Math.max(0.3, gx2 * LX + gy2 * LY + gz2 * LZ) * 1.15 + 0.15;
        const r = Math.min(255, d.col[0] * br + d.gl * 60), g = Math.min(255, d.col[1] * br + d.gl * 30), bl = Math.min(255, d.col[2] * br + d.gl * 10);
        ctx.fillStyle = `rgba(${r | 0},${g | 0},${bl | 0},${d.al.toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(d.P[fc[0]][0], d.P[fc[0]][1]);
        for (let j = 1; j < 4; j++) ctx.lineTo(d.P[fc[j]][0], d.P[fc[j]][1]);
        ctx.closePath(); ctx.fill();
        if (d.al > 0.9) { ctx.strokeStyle = "rgba(255,240,225,.08)"; ctx.lineWidth = 0.6; ctx.stroke(); }
      }
    }
    if (beam > 0 && beam < 1 && m < 0.05) {
      const by = cy + beamY * SC * Math.cos(rxG), half = N * 0.58 * SC;
      const gr = ctx.createLinearGradient(0, by - 16, 0, by + 16);
      gr.addColorStop(0, "rgba(226,86,43,0)"); gr.addColorStop(0.5, "rgba(226,86,43,.55)"); gr.addColorStop(1, "rgba(226,86,43,0)");
      ctx.fillStyle = gr; ctx.fillRect(cx - half, by - 16, half * 2, 32);
      ctx.fillStyle = "rgba(255,170,120,.95)"; ctx.fillRect(cx - half, by - 1, half * 2, 2);
    }
  };

  const fade = (el, a, dir) => {
    el.style.opacity = a.toFixed(3); el.style.transform = `translateY(${((1 - a) * dir * 22).toFixed(1)}px)`;
    el.style.pointerEvents = a > 0.8 ? "auto" : "none";
  };
  const overlay = (p) => {
    const mob = W < 820, ox = mob ? 0 : W * 0.1, oy = mob ? H * 0.13 : 0;
    fls.forEach((el, i) => {
      const o = io(seg(p, 0.74 + i * 0.02, 0.88 + i * 0.02));
      let x, y, sc = 1, z = 3;
      if (i < photos.length) {
        const th = i * 1.5708 + 0.5 + p * 5 + TM * 0.3, sn = Math.sin(th), k = 0.35 + 0.65 * o;
        x = ox + Math.cos(th) * (mob ? W * 0.4 : Math.min(260, W * 0.2)) * k;
        y = oy + (mob ? H * 0.12 : 125) + sn * (mob ? H * 0.05 : 58) * k;
        sc = 0.8 + 0.25 * sn; z = sn < 0 ? 0 : 3; // behind the cup when on the far side of the orbit
      } else {
        const c = CHIPS[i - photos.length] || [0, 0];
        x = ox + c[0]; y = oy + c[1] + Math.sin(p * 9 + i + TM) * 6;
      }
      el.style.opacity = o.toFixed(3); el.style.zIndex = z;
      el.style.transform = `translate(${(x - sizes[i][0] / 2).toFixed(1)}px,${(y - sizes[i][1] / 2).toFixed(1)}px) scale(${sc.toFixed(3)})`;
    });
    const a2 = seg(p, 0.6, 0.7);
    fade(t0, 1 - seg(p, 0.26, 0.34), -1);
    fade(t1, Math.min(seg(p, 0.3, 0.38), 1 - seg(p, 0.5, 0.57)), 1);
    fade(t2, a2, 1);
    cta.tabIndex = a2 > 0.8 ? 0 : -1;
    hint.style.opacity = (1 - seg(p, 0, 0.05)).toFixed(3);
    bar.style.transform = `scaleX(${p.toFixed(3)})`;
  };
  const all = (p) => { render(p); overlay(p); };

  measure();
  if (reduced) {
    section.classList.add("qc-static");
    all(1);
    const onR = () => { measure(); all(1); };
    window.addEventListener("resize", onR);
    return () => window.removeEventListener("resize", onR);
  }

  let shown = 0, goal = 0, raf = 0, last = 0, vis = true;
  const target = () => {
    const r = section.getBoundingClientRect(), span = r.height - window.innerHeight;
    return span > 0 ? clamp01(-r.top / span) : 1;
  };
  const tick = (now) => {
    raf = 0; TM = now / 1000; goal = target();
    const dt = Math.min(64, now - (last || now - 16)); last = now;
    shown += (goal - shown) * (1 - Math.pow(0.84, dt / 16.7)); // glide toward the scroll position
    if (Math.abs(goal - shown) < 0.0004) shown = goal;
    all(shown);
    if (vis && !document.hidden && (shown !== goal || shown > 0.6)) raf = requestAnimationFrame(tick); else last = 0; // steam keeps drifting once the cup is formed
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };
  const onResize = () => { measure(); kick(); };
  window.addEventListener("scroll", kick, { passive: true });
  window.addEventListener("resize", onResize);
  const onVisible = () => { if (!document.hidden && vis) kick(); };
  document.addEventListener("visibilitychange", onVisible);
  const watch = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((es) => { vis = es[0].isIntersecting; if (vis) kick(); })
    : null;
  if (watch) watch.observe(section);
  shown = goal = target(); all(shown); kick();
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("scroll", kick); window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVisible);
    if (watch) watch.disconnect();
  };
}
