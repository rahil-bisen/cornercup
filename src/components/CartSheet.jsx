import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, m, useDragControls, useIsPresent, useReducedMotionConfig } from "motion/react";
import { money } from "../lib/money.js";
import CartLine from "./CartLine.jsx";
import Roll from "./motion/Roll.jsx";
import TestModeNotice from "./TestModeNotice.jsx";
import { MotionButton } from "./MotionButton.jsx";
import { SNAPPY, SPRING, useEnter } from "../lib/motionRoot.jsx";

// The sheet is mounted only while it is open, so its focus work belongs in a component that exists for
// exactly that lifetime: moving focus in on open and returning it to whatever opened the sheet (the cart
// bar) on close, including the close that comes from Escape or a backdrop tap.
// It slides up on a spring over a fading backdrop and slides back down when closed: AnimatePresence keeps
// it mounted for that exit (and removes it at once if Motion has not loaded yet). It can also be dragged
// down by its handle to close (past a quarter of its height, or a quick flick).
export default function CartSheet(props) {
  // The first open on a weak phone spent ~0.5 s laying out text in font sizes and weights the menu hadn't
  // used yet. So once, when the phone is next idle after this mounts (the first item added), a hidden,
  // inert copy is laid out and removed; the guest's first tap then opens it as fast as later ones.
  const [warm, setWarm] = useState("waiting");
  useEffect(() => {
    if (warm !== "waiting") return undefined;
    const go = () => setWarm("now");
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(go, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(go, 1000);
    return () => clearTimeout(id);
  }, [warm]);
  return (
    <>
      <AnimatePresence>{props.open && <OpenCartSheet key="sheet" {...props} />}</AnimatePresence>
      {warm === "now" && !props.open && <OpenCartSheet {...props} ghost onWarmed={() => setWarm("done")} />}
    </>
  );
}


function OpenCartSheet({
  lines,
  note,
  onNote,
  // Per-line notes, keyed by line key, and their setter.
  itemNotes = {},
  onItemNote = () => {},
  onQty,
  // Opens the customise sheet on a line with options.
  onEditLine = () => {},
  // Takes a line out (swipe, or − at one); the page offers Undo.
  onRemove = () => {},
  // The page's "Removed Latte · Undo" toast, shown inside the sheet while it is open.
  undo = null,
  onClose,
  onPlace,
  total,
  placing,
  error,
  tableLabel,
  // True only when this café reports a live payment gateway, so the copy never promises an online
  // checkout that the deployment cannot take.
  payOnline = false,
  // Gateway test keys or sandbox: say so before the guest pays.
  testMode = false,
  // True when the server has said it cannot accept orders, so the guest learns it before sending.
  orderingClosed = false,
  orderingClosedMessage = "",
  // Loyalty: the reward or offer lines the server will add, and the stamp-card section.
  discountLines = [],
  loyaltySlot = null,
  // "Add to Order #21" when the cart joins an open order; otherwise the usual send label.
  placeLabel = "",
  // One line shown before the browser asks for location, when this café checks it for this order.
  locationNote = "",
  // The hidden warm-up copy (see CartSheet): no focus, inert or key handling, removed after one layout.
  ghost = false,
  onWarmed = null,
}) {
  const sheetRef = useRef(null);
  useLayoutEffect(() => {
    if (!ghost) return;
    void sheetRef.current?.offsetHeight; // lay it out now, while the phone is idle
    onWarmed();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Which line's note field is open. A line that already has a note shows its field from the start.
  const [editingNote, setEditingNote] = useState(null);
  const itemCount = lines.reduce((sum, line) => sum + line.qty, 0);
  const closeRef = useRef(null);
  const restoreRef = useRef(null);
  // The callbacks are read through refs so the effect below runs once per open, not once per render:
  // a new onClose identity on every parent render would otherwise pull focus back to the close button
  // while the guest is typing a note.
  const onCloseRef = useRef(onClose);
  const placingRef = useRef(placing);
  onCloseRef.current = onClose;
  placingRef.current = placing;
  // While it slides away the sheet no longer takes taps, so a quick second tap reaches the menu.
  const present = useIsPresent();
  const fadeIn = useEnter({ opacity: 0 }, { opacity: 1 });
  const slideUp = useEnter({ y: "100%" }, { y: 0 });
  const drag = useDragControls();
  const reduceMotion = useReducedMotionConfig();
  // Lines already in the cart when it opened don't play the "new line" entrance; later ones do.
  const openedWith = useRef(new Set(lines.map((line) => line.key)));
  // Emptied while open: show the empty cup, then close after 1.2 s unless the guest touches the sheet.
  const [emptyCloseArmed, setEmptyCloseArmed] = useState(true);
  useEffect(() => {
    if (ghost || lines.length > 0 || !emptyCloseArmed) return undefined;
    const timer = setTimeout(() => onCloseRef.current(), 1200);
    return () => clearTimeout(timer);
  }, [lines.length, emptyCloseArmed]);
  const startDrag = (event) => {
    if (!placingRef.current) drag.start(event);
  };
  const dragEnd = (_event, info) => {
    const height = sheetRef.current ? sheetRef.current.offsetHeight : 600;
    if (placingRef.current) return;
    if (info.offset.y > height * 0.25 || info.velocity.y > 600) onCloseRef.current();
  };

  // Runs while the sheet is present; its cleanup (un-inert, focus back to the opener) runs as soon as
  // the close starts, not after the slide-down, so the menu is usable straight away.
  useEffect(() => {
    if (!present || ghost) return;
    const opener = document.activeElement;
    restoreRef.current = opener;

    // Everything beside the dialog — the menu behind it, the cart bar it was opened from — is made
    // inert while the sheet is open, so a screen reader or a stray click cannot reach it. Only siblings
    // of the dialog's own ancestors are marked, never an ancestor and never the dialog, or the sheet
    // would take itself out of the accessibility tree. Whatever was already inert is left alone.
    const inerted = [];
    for (let node = sheetRef.current; node && node !== document.body; node = node.parentElement) {
      const parent = node.parentElement;
      if (!parent) break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node) continue;
        if (sibling.tagName === "SCRIPT" || sibling.tagName === "STYLE") continue;
        if (sibling.hasAttribute("inert")) continue;
        sibling.setAttribute("inert", "");
        inerted.push(sibling);
      }
    }

    if (closeRef.current) closeRef.current.focus();

    const onKeyDown = (event) => {
      // Escape closes the sheet, but never while the order is being sent: the reply is what decides
      // whether the cart is cleared, and a guest who dismissed the sheet here would lose that answer.
      if (event.key === "Escape") {
        if (placingRef.current) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const focusable = sheet.querySelectorAll(
        'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      // Un-inert before moving focus back: an inert opener cannot receive it.
      inerted.forEach((element) => element.removeAttribute("inert"));
      const target = restoreRef.current;
      // A remount of the page (or a fired navigation) may have removed the opener already.
      if (target && typeof target.focus === "function" && document.contains(target)) target.focus();
    };
  }, [present]);

  return (
    <m.div
      className={ghost ? "sheet-backdrop sheet-ghost" : present ? "sheet-backdrop" : "sheet-backdrop leaving"}
      onClick={onClose}
      role="presentation"
      aria-hidden={ghost || undefined}
      inert={present && !ghost ? undefined : ""}
      {...fadeIn}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
    >
      <m.div
        className="sheet"
        {...slideUp}
        exit={{ y: "100%" }}
        transition={SPRING}
        drag={reduceMotion ? false : "y"}
        dragControls={drag}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 1 }}
        onDragEnd={dragEnd}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-sheet-title"
        ref={sheetRef}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={() => lines.length === 0 && setEmptyCloseArmed(false)}
      >
        {/* The grab handle: drag it (or the header) down to close. */}
        <div className="sheet-handle" onPointerDown={startDrag} aria-hidden="true">
          <div className="sheet-grip" />
        </div>
        <header className="sheet-head" onPointerDown={startDrag}>
          <div>
            <p className="eyebrow">Your order</p>
            <h2 id="cart-sheet-title">{tableLabel}</h2>
          </div>
          <button type="button" className="icon-btn" ref={closeRef} onClick={onClose} aria-label="Close order">
            ✕
          </button>
        </header>

        <div className="sheet-body">
          {lines.length > 0 && (
            <p className="sheet-summary">
              {itemCount} {itemCount === 1 ? "item" : "items"} · check your order before sending it
            </p>
          )}
          {lines.length === 0 ? (
            <div className="cart-empty" role="status">
              <svg viewBox="0 0 64 64" width="72" height="72" aria-hidden="true" focusable="false">
                <path d="M14 22h30l-3 28a5 5 0 0 1-5 4.5H22a5 5 0 0 1-5-4.5L14 22Z" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
                <path d="M44 27h4a6 6 0 0 1 0 12h-5" fill="none" stroke="currentColor" strokeWidth="2.5" />
                <path d="M24 10c-2 3 2 5 0 8M32 8c-2 3 2 5 0 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.5" />
              </svg>
              <p>Your order is empty</p>
            </div>
          ) : (
          <ul className="sheet-lines">
            <AnimatePresence initial={false} mode="popLayout">
              {lines.map((line) => (
                <CartLine
                  key={line.key}
                  line={line}
                  isNew={!openedWith.current.has(line.key)}
                  note={itemNotes[line.key] || ""}
                  noteOpen={editingNote === line.key || Boolean(itemNotes[line.key])}
                  onOpenNote={() => setEditingNote(line.key)}
                  onCloseNote={() => setEditingNote(null)}
                  onNote={onItemNote}
                  onQty={onQty}
                  onEdit={onEditLine}
                  onRemove={onRemove}
                />
              ))}
              {/* Savings slide in green from the right; the total below ticks down to match. */}
              {discountLines.map((line) => (
                <m.li
                  key={`discount-${line.key}`}
                  className="sheet-line sheet-line-discount"
                  initial={reduceMotion ? false : { opacity: 0, x: 32 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, x: 32 }}
                  transition={reduceMotion ? { duration: 0 } : SNAPPY}
                >
                  <div className="sheet-line-text">
                    <p className="sheet-line-name">🎁 {line.name}</p>
                  </div>
                  <span className="sheet-line-price">{line.priceCents < 0 ? `−${money(-line.priceCents)}` : money(0)}</span>
                </m.li>
              ))}
            </AnimatePresence>
          </ul>
          )}

          {loyaltySlot}

          {onNote && (
          <label className="field">
            <span>Anything else the kitchen should know? (optional)</span>
            <textarea
              rows={2}
              maxLength={300}
              placeholder="Allergies, or anything for the whole order"
              value={note}
              onChange={(event) => onNote(event.target.value)}
            />
          </label>
          )}

          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="sheet-foot">
          {/* The reassurance sits above the action, so the button a thumb aims for is the last thing
              in the sheet and the first thing kept when the on-screen keyboard eats the height. */}
          {orderingClosed ? (
            <p className="alert" role="status">
              {orderingClosedMessage}
            </p>
          ) : (
            <p className="muted small center">
              {payOnline
                ? "Pay on the next screen, or at the counter. Online payments are by UPI only."
                : "Pay at the counter when you collect — card, cash or UPI."}
            </p>
          )}
          {payOnline && testMode && <TestModeNotice />}
          {locationNote && !orderingClosed && <p className="muted small center location-note">📍 {locationNote}</p>}
          <div className="sheet-total">
            <span className="muted">Total</span>
            <strong aria-live="polite" aria-atomic="true">
              <Roll value={total} text={money(total)} />
            </strong>
          </div>
          {undo}
          <MotionButton
            className={placing ? "btn primary is-pending" : "btn primary"}
            primary
            arrow={false}
            status={placing ? "busy" : "idle"}
            onClick={onPlace}
            disabled={lines.length === 0 || orderingClosed || lines.some((line) => line.problem)}
          >
            {placing ? "Sending…" : placeLabel || (payOnline ? "Send order & pay" : "Send order")}
          </MotionButton>
          <button type="button" className="link-btn center-self" onClick={onClose}>
            Add more items
          </button>
        </footer>
      </m.div>
    </m.div>
  );
}
