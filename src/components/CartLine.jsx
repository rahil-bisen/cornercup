// One cart line in the sheet. Swipe it left to reveal a red Remove; past the threshold (or a flick, or
// a tap on Remove) it collapses and the page offers Undo. A visible Remove link does the same for
// keyboards and anyone who doesn't swipe. Changing the quantity ticks the price and bounces the
// thumbnail; a line that arrives while the sheet is open slides in from the top with a warm glow.
// Transform and opacity only; with reduced motion everything still works, just without movement.
import { useRef, useState } from "react";
import { m, useReducedMotion } from "motion/react";
import { money } from "../lib/money.js";
import { MAX_QTY, canAdd } from "../lib/cartLines.js";
import { optionsSummary, problemText } from "../lib/cartLines.js";
import { placeholderInitial, resolveItemImage } from "../lib/menuImages.js";
import { SNAPPY } from "../lib/motionRoot.jsx";
import Roll from "./motion/Roll.jsx";

const INSTANT = { duration: 0 };
const REVEAL = -88; // where the row rests with Remove showing
const THRESHOLD = -150; // past this, letting go removes
const EXIT = { opacity: 0, x: "-100%", transition: { duration: 0.2, ease: "easeIn" } };

export default function CartLine({ line, isNew, note, noteOpen, onOpenNote, onCloseNote, onNote, onQty, onEdit, onRemove }) {
  const reduce = useReducedMotion();
  const move = reduce ? INSTANT : SNAPPY;
  const [revealed, setRevealed] = useState(false);
  const dragged = useRef(false);
  const id = line.key;
  const name = line.item.name;
  const summary = optionsSummary(line.options);
  const editable = line.groups && line.groups.length > 0;
  const src = resolveItemImage(line.item, line.item.category);
  const noteField = `item-note-${id}`;

  const onDragEnd = (_event, info) => {
    if (info.offset.x < THRESHOLD || info.velocity.x < -700) onRemove(line);
    else setRevealed(info.offset.x < REVEAL / 2);
    // A drag ends with a click on whatever is under the finger; ignore that one.
    setTimeout(() => (dragged.current = false), 0);
  };

  return (
    <m.li
      layout={reduce ? false : "position"}
      className="sheet-line swipe-line"
      initial={isNew && !reduce ? { opacity: 0, y: -24 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? { opacity: 0, transition: INSTANT } : EXIT}
      transition={move}
    >
      {isNew && !reduce && (
        <m.span className="line-glow" aria-hidden="true" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 1.4, delay: 0.25 }} />
      )}
      <button type="button" className="swipe-remove" tabIndex={revealed ? 0 : -1} aria-hidden={!revealed} onClick={() => onRemove(line)}>
        Remove
      </button>
      <m.div
        className="swipe-row"
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -220, right: 0 }}
        dragElastic={{ left: 0.25, right: 0 }}
        dragSnapToOrigin={false}
        animate={{ x: revealed ? REVEAL : 0 }}
        transition={move}
        onDragStart={() => (dragged.current = true)}
        onDragEnd={onDragEnd}
        onClickCapture={(event) => {
          if (dragged.current) {
            event.stopPropagation();
            event.preventDefault();
          } else if (revealed) setRevealed(false);
        }}
      >
        <m.span key={line.qty} className="sheet-thumb" aria-hidden="true" initial={reduce ? false : { scale: 0.82 }} animate={{ scale: 1 }} transition={reduce ? INSTANT : { type: "spring", visualDuration: 0.35, bounce: 0.6 }}>
          {src ? <img src={src} alt="" width="40" height="40" /> : placeholderInitial(line.item)}
        </m.span>
        <div className="sheet-line-text">
          {editable ? (
            <button type="button" className="sheet-line-edit" onClick={() => onEdit(id)} aria-label={`Change ${name}${summary ? `, ${summary}` : ""}`}>
              <span className="sheet-line-name">{name}</span>
              {summary && <span className="line-options">{summary}</span>}
              <span className="sheet-line-change">Change</span>
            </button>
          ) : (
            <p className="sheet-line-name">{name}</p>
          )}
          {line.problem && (
            <p className="sheet-line-problem" role="alert">
              {problemText(line.problem)} — tap to change
            </p>
          )}
          {line.qty > 1 && <p className="muted small">{money(line.unitCents)} each</p>}
          {noteOpen ? (
            <label className="sheet-item-note" htmlFor={noteField}>
              <span className="sr-only">Note for {name}</span>
              <input
                id={noteField}
                type="text"
                maxLength={120}
                autoComplete="off"
                placeholder="e.g. less sugar, no onion"
                value={note}
                autoFocus={!note}
                onChange={(event) => onNote(id, event.target.value)}
                onBlur={() => {
                  if (!note.trim()) onCloseNote();
                }}
              />
            </label>
          ) : (
            <span className="sheet-line-links">
              <button type="button" className="link-btn sheet-add-note" onClick={onOpenNote}>
                + Add a note
              </button>
              <button type="button" className="link-btn sheet-remove" onClick={() => onRemove(line)} aria-label={`Remove ${name} from your order`}>
                Remove
              </button>
            </span>
          )}
        </div>
        <div className="sheet-line-side">
          <div className="stepper">
            <button type="button" onClick={() => (line.qty <= 1 ? onRemove(line) : onQty(id, line.qty - 1))} aria-label={`Remove one ${name}`}>
              −
            </button>
            <span aria-live="polite">{line.qty}</span>
            <button
              type="button"
              onClick={() => onQty(id, line.qty + 1)}
              disabled={!canAdd(line.item, line.qty)}
              aria-disabled={canAdd(line.item, line.qty) ? undefined : "true"}
              aria-label={canAdd(line.item, line.qty) ? `Add one ${name}` : `Maximum of ${MAX_QTY} reached for ${name}`}
            >
              +
            </button>
          </div>
          <span className="sheet-line-price">
            <Roll value={line.unitCents * line.qty} text={money(line.unitCents * line.qty)} />
          </span>
        </div>
      </m.div>
    </m.li>
  );
}
