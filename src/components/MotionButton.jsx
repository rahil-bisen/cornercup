// <MotionButton> and <MotionLink>: the press feel every button shares.
//   - hover lifts 2px and grows to 1.03 on a spring (mouse only: Motion ignores touch for hover);
//   - press squeezes to 0.96; the keyboard focus ring comes from CSS and is never hidden;
//   - `primary`: a shine sweeps across on hover, an arrow slides right, and a click sends a ripple out
//     from the pointer;
//   - `status` ("idle" | "busy" | "done") on async buttons: a spinner replaces the label while busy, a
//     check draws in when done, and the button refuses clicks while busy so nothing is sent twice.
// Starting styles are never rendered on the server (the homepage is prerendered and the CSP blocks
// style attributes): hover and tap states render nothing until they happen. The spinner, check and
// ripple are plain CSS (styles.css, .mb-*), so this file adds nothing beyond `m` to the main bundle.
import { forwardRef, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { m } from "motion/react";
import { SNAPPY } from "../lib/motionRoot.jsx";

const MLink = m.create(Link);

const PRESS = { hover: { y: -2, scale: 1.03 }, tap: { scale: 0.96 } };
// For a magnetic button the pull moves `y` itself (see useMagnetic in src/pages/homeMotion.jsx).
const PRESS_NO_LIFT = { hover: { scale: 1.03 }, tap: { scale: 0.96 } };
const ARROW = { hover: { x: 4 } };

function Ripples({ ripples, onDone }) {
  return ripples.map((r) => (
    <span
      key={r.id}
      className="mb-ripple"
      aria-hidden="true"
      style={{ left: r.x - r.size / 2, top: r.y - r.size / 2, width: r.size, height: r.size }}
      onAnimationEnd={() => onDone(r.id)}
    />
  ));
}

function useRipples(enabled) {
  const [ripples, setRipples] = useState([]);
  const next = useRef(0);
  const add = (e) => {
    // No ripple for reduced motion: with animations off it would never end (or fade).
    if (!enabled || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.2;
    const id = ++next.current;
    setRipples((list) => [...list.slice(-3), { id, x: e.clientX - rect.left, y: e.clientY - rect.top, size }]);
  };
  const done = (id) => setRipples((list) => list.filter((r) => r.id !== id));
  return { ripples, add, done };
}

function Inner({ children, primary, arrow, status, ripples, onRippleDone }) {
  return (
    <>
      {primary && <span className="mb-shine" aria-hidden="true" />}
      {primary && <Ripples ripples={ripples} onDone={onRippleDone} />}
      <span className={status && status !== "idle" ? "mb-label mb-hide" : "mb-label"}>
        {children}
        {arrow && (
          <m.span className="mb-arrow" aria-hidden="true" variants={ARROW} transition={SNAPPY}>
            →
          </m.span>
        )}
      </span>
      {status === "busy" && (
        <span className="mb-state" aria-hidden="true">
          <span className="mb-spinner" />
        </span>
      )}
      {status === "done" && (
        <span className="mb-state" aria-hidden="true">
          <svg className="tick-draw" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1" />
          </svg>
        </span>
      )}
    </>
  );
}

function classes(className, primary) {
  return ["mb", primary ? "mb-primary" : "", className || ""].filter(Boolean).join(" ");
}

export const MotionButton = forwardRef(function MotionButton(
  { primary = false, arrow = primary, status = "idle", magnetic, className, children, onClick, onPointerDown, disabled, type = "button", ...rest },
  ref
) {
  const busy = status === "busy";
  const { ripples, add, done } = useRipples(primary && !disabled && !busy);
  return (
    <m.button
      ref={ref}
      type={type}
      className={classes(className, primary)}
      variants={magnetic ? PRESS_NO_LIFT : PRESS}
      whileHover={disabled || busy ? undefined : "hover"}
      whileTap={disabled || busy ? undefined : "tap"}
      transition={SNAPPY}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onPointerDown={(e) => {
        add(e);
        onPointerDown?.(e);
      }}
      onClick={(e) => {
        if (busy) return;
        onClick?.(e);
      }}
      {...magnetic}
      {...rest}
    >
      <Inner primary={primary} arrow={arrow} status={status} ripples={ripples} onRippleDone={done}>
        {children}
      </Inner>
      {status === "done" && <span className="sr-only" role="status">Done</span>}
    </m.button>
  );
});

// A link that feels like a button: `to` for a page in the app, `href` for anything else.
export const MotionLink = forwardRef(function MotionLink(
  { primary = false, arrow = primary, magnetic, className, children, onPointerDown, to, ...rest },
  ref
) {
  const { ripples, add, done } = useRipples(primary);
  const Component = to ? MLink : m.a;
  return (
    <Component
      ref={ref}
      to={to}
      className={classes(className, primary)}
      variants={magnetic ? PRESS_NO_LIFT : PRESS}
      whileHover="hover"
      whileTap="tap"
      transition={SNAPPY}
      onPointerDown={(e) => {
        add(e);
        onPointerDown?.(e);
      }}
      {...magnetic}
      {...rest}
    >
      <Inner primary={primary} arrow={arrow} ripples={ripples} onRippleDone={done}>
        {children}
      </Inner>
    </Component>
  );
});
