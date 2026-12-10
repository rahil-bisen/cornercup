import { useEffect, useRef } from "react";
import "./soda-fill.css";
import { isLite } from "../lib/lite.js";

// Animated orange soda behind the free-trial box. Put it as the first child of the orange box;
// `levelRef` is the element the soda should stop just above (the "Get started" eyebrow).
export default function SodaFill({ levelRef }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const box = canvas && canvas.parentElement;
    // Lite: no script at all; html.lite paints the full, still glass in CSS (soda-fill.css).
    if (!box || typeof window.matchMedia !== "function" || isLite()) return undefined;
    let live = true;
    let destroy = null;
    const start = () =>
      import("../lib/sodaFill.js").then(({ mountSoda }) => {
        if (live) destroy = mountSoda(box, canvas, levelRef && levelRef.current);
      });
    if (typeof IntersectionObserver !== "function") {
      start();
      return () => { live = false; };
    }
    const near = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        near.disconnect();
        start();
      },
      { rootMargin: "600px 0px" }
    );
    near.observe(box);
    return () => {
      live = false;
      near.disconnect();
      if (typeof destroy === "function") destroy();
    };
  }, [levelRef]);
  return <canvas ref={ref} className="soda-fill" aria-hidden="true" />;
}
