import { useEffect, useRef } from "react";
import "./paper-unfold.css";

const ROWS = [
  ["Changing a price", "Reprint the menu", "Edit it, live in seconds"],
  ["Taking an order", "A waiter writes it down", "Straight onto your screen"],
  ["Paying", "Wait for the bill", "UPI on their phone"],
  ["Sold out items", "Found out at the table", "Switched off in one tap"],
];

// "Paper menu vs CornerQR": a crumpled paper ball that opens out to fill the screen as you scroll.
export default function PaperUnfold() {
  const ref = useRef(null);
  // The effect's script loads only as the section comes near, so it stays out of the first download.
  useEffect(() => {
    const node = ref.current;
    let live = true;
    let destroy = null;
    const start = () =>
      import("./paperUnfold.js").then(({ mountPaperUnfold }) => {
        if (live) destroy = mountPaperUnfold(node);
      });
    if (typeof IntersectionObserver !== "function") {
      start();
      return () => (live = false);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        start();
      },
      { rootMargin: "800px 0px" }
    );
    io.observe(node);
    return () => {
      live = false;
      io.disconnect();
      if (typeof destroy === "function") destroy();
    };
  }, []);
  return (
    <section ref={ref} className="pu" aria-label="Paper menu compared with CornerQR">
      <div className="pu-stick">
        <div className="pu-shadow" aria-hidden="true" />
        <p className="cq-h pu-caption" aria-hidden="true">Still handing out paper menus?<span>Scroll to unfold</span></p>
        <div className="pu-sheet">
          <div className="pu-heavy" aria-hidden="true" />
          <div className="pu-light" aria-hidden="true" />
          <div className="pu-ballshade" aria-hidden="true" />
          <div className="pu-content">
            <p className="pu-eyebrow">The difference</p>
            <h2 className="cq-h pu-title">Paper menu vs <span className="pu-brand">CornerQR</span></h2>
            <div className="pu-grid" role="table">
              <div className="pu-row pu-head" role="row">
                <span role="columnheader" />
                <span role="columnheader">Paper menu</span>
                <span role="columnheader" className="pu-q">CornerQR</span>
              </div>
              {ROWS.map(([k, old, now]) => (
                <div key={k} className="pu-row" role="row">
                  <span role="rowheader" className="pu-k">{k}</span>
                  <span role="cell" className="pu-old" data-l="Paper menu"><s>{old}</s></span>
                  <span role="cell" className="pu-new" data-l="CornerQR">{now}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
