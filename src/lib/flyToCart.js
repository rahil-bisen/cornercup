// "Add to cart" projectile: a small copy of the item's photo (or a dot if there is no photo)
// is thrown from the + button in an arc and drops into the cart bar, which then gives a little bump.
// Web Animations API only, no dependencies. About 0.4 s.
import { isLite } from "./lite.js";

const MS = 400;

export function flyToCart(button) {
  if (!button || isLite() || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  // A disabled + (the item is at its limit) adds nothing, so nothing is thrown.
  if (button.disabled || button.getAttribute("aria-disabled") === "true") return;
  const from = button.getBoundingClientRect();
  const thumb = button.closest("li")?.querySelector(".menu-thumb");
  const img = thumb?.querySelector("img");

  // wait one frame: on the first add the cart bar has only just been rendered
  requestAnimationFrame(() => {
    const target = document.querySelector(".cart-count") || document.querySelector(".cart-bar");
    let to = target
      ? target.getBoundingClientRect()
      : { left: innerWidth / 2 - 10, top: innerHeight - 40, width: 20, height: 20 };
    // On the first add the cart bar is still sliding up: aim where it comes to rest.
    const wrap = target && target.closest(".cart-bar-wrap");
    const slide = wrap ? new DOMMatrixReadOnly(getComputedStyle(wrap).transform).m42 : 0;
    if (slide) to = { left: to.left, top: to.top - slide, width: to.width, height: to.height };

    const size = 44;
    const ball = document.createElement("div");
    ball.setAttribute("aria-hidden", "true");
    Object.assign(ball.style, {
      position: "fixed", left: "0", top: "0", width: size + "px", height: size + "px",
      borderRadius: "50%", zIndex: "9999", pointerEvents: "none",
      background: img ? `center/cover url("${img.currentSrc || img.src}")` : "#c2410c",
      boxShadow: "0 6px 16px rgba(36,23,17,.35)", border: "2px solid #fff",
      display: "grid", placeItems: "center", color: "#fff", font: "700 20px Fraunces, Georgia, serif",
    });
    if (!img) ball.textContent = thumb?.textContent.trim().slice(0, 1) || ""; // letter tile when there's no photo
    document.body.appendChild(ball);

    const x0 = from.left + from.width / 2 - size / 2, y0 = from.top + from.height / 2 - size / 2;
    const x1 = to.left + to.width / 2 - size / 2, y1 = to.top + to.height / 2 - size / 2;
    // arc peak: a bit above whichever end is higher, so it rises and then drops like a throw
    const lift = Math.max(80, Math.abs(x1 - x0) * 0.35);
    const peakY = Math.min(y0, y1) - lift;

    // sample a real parabola through start, peak and end (quadratic Bézier with that apex)
    const cy = 2 * peakY - (y0 + y1) / 2;
    const frames = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24, u = 1 - t;
      const x = x0 + (x1 - x0) * t;
      const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
      const s = 1 - 0.6 * t; // shrinks as it falls into the cart
      frames.push({ transform: `translate(${x}px,${y}px) scale(${s}) rotate(${t * 220}deg)`, opacity: t > 0.9 ? (1 - t) * 10 : 1 });
    }
    const anim = ball.animate(frames, { duration: MS, easing: "cubic-bezier(.3,.1,.5,1)" });
    anim.onfinish = anim.oncancel = () => {
      ball.remove();
      document.querySelector(".cart-bar")?.animate(
        [{ transform: "scale(1)" }, { transform: "scale(1.06)" }, { transform: "scale(.98)" }, { transform: "scale(1)" }],
        { duration: 220, easing: "ease-out" },
      );
    };
  });
}
