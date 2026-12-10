// The customise sheet: an item's option groups (Size, Milk, Add-ons…), a quantity and a note, then
// "Add to order · ₹190". Loaded only when a guest first taps + on an item with options. The price here
// is a preview: the server prices the line again from its own menu.
//   Single-choice groups are chips with one highlight that slides between them (layoutId); a size
//   chip shows a cup that grows with the size. Several-choice groups are checkboxes with "max N".
//   Sold-out options are greyed and marked. Defaults start selected. The Add button stays disabled
//   and says what is missing ("Choose a size") until every required group is filled.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { m, useReducedMotionConfig } from "motion/react";
import { money } from "../lib/money.js";
import { placeholderInitial, resolveItemImage } from "../lib/menuImages.js";
import { MAX_QTY, choiceProblem, defaultOptionIds, unitPrice } from "../lib/cartLines.js";
import { SNAPPY, SPRING, useEnter } from "../lib/motionRoot.jsx";
import Roll from "./motion/Roll.jsx";

const INSTANT = { duration: 0 };
const SIZE_GROUP = /^(size|cup size)$/i;

function delta(cents) {
  if (!cents) return "";
  return cents > 0 ? `+${money(cents).replace(/\.00$/, "")}` : `−${money(-cents).replace(/\.00$/, "")}`;
}

// A cup outline that grows with the size: the first option smallest, the last largest.
function CupIcon({ step, steps }) {
  const scale = steps > 1 ? 0.7 + (0.45 * step) / (steps - 1) : 1;
  return (
    <svg className="cup-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <g transform={`translate(12 21) scale(${scale.toFixed(3)}) translate(-12 -21)`}>
        <path d="M6 8h11l-1.2 11.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8L6 8Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
        <path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H16.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      </g>
    </svg>
  );
}

export default function CustomiseSheet({ item, groups, initial, editing = false, onSave, onClose }) {
  const reduce = useReducedMotionConfig();
  const tap = reduce ? INSTANT : SNAPPY;
  const titleId = useId();
  const [chosen, setChosen] = useState(() => {
    const start = initial && initial.optionIds ? initial.optionIds : defaultOptionIds(groups);
    // Never start with a sold-out choice selected: the guest picks again.
    const available = new Set(groups.flatMap((g) => g.options.filter((o) => o.available).map((o) => o.id)));
    return start.filter((id) => available.has(id));
  });
  const [qty, setQty] = useState(() => (initial && initial.qty) || 1);
  const [note, setNote] = useState(() => (initial && initial.note) || "");
  const sheetRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const fadeIn = useEnter({ opacity: 0 }, { opacity: 1 });
  const slideUp = useEnter({ y: "100%" }, { y: 0 });

  const problem = choiceProblem(groups, chosen);
  const unit = unitPrice(item, groups, chosen);
  const total = unit * qty;
  const src = resolveItemImage(item, item.category);

  // Focus in on open, back to the opener on close; Escape closes; Tab stays inside.
  useEffect(() => {
    const opener = document.activeElement;
    if (closeRef.current) closeRef.current.focus();
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !sheetRef.current) return;
      const focusable = sheetRef.current.querySelectorAll("button:not([disabled]), input:not([disabled]), textarea");
      if (!focusable.length) return;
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
    document.addEventListener("keydown", onKey);
    document.body.classList.add("sheet-open");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("sheet-open");
      if (opener && typeof opener.focus === "function" && document.contains(opener)) opener.focus();
    };
  }, []);

  const pickSingle = (group, option) => {
    if (!option.available) return;
    setChosen((current) => {
      const others = current.filter((id) => !group.options.some((o) => o.id === id));
      // Tapping the chosen chip of an optional group clears it.
      if (current.includes(option.id) && group.min === 0) return others;
      return [...others, option.id];
    });
  };
  const toggleMulti = (group, option) => {
    if (!option.available) return;
    setChosen((current) => {
      if (current.includes(option.id)) return current.filter((id) => id !== option.id);
      const inGroup = current.filter((id) => group.options.some((o) => o.id === id)).length;
      if (inGroup >= group.max) return current;
      return [...current, option.id];
    });
  };

  const buttonLabel = useMemo(() => {
    if (!problem) return null;
    if (problem.reason === "missing" && problem.group) {
      return problem.group.type === "single" ? `Choose a ${problem.group.name.toLowerCase()}` : `Choose ${problem.group.min} ${problem.group.name.toLowerCase()}`;
    }
    return "Check your choices";
  }, [problem]);

  return (
    <m.div className="sheet-backdrop customise-backdrop" role="presentation" onClick={onClose} {...fadeIn} transition={{ duration: 0.18 }}>
      <m.div
        ref={sheetRef}
        className="sheet customise-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        {...slideUp}
        transition={reduce ? INSTANT : SPRING}
      >
        <header className="sheet-head customise-head">
          {src ? (
            <span className="menu-thumb customise-thumb">
              <img src={src} alt="" width="56" height="56" />
            </span>
          ) : (
            <span className="menu-thumb menu-thumb-placeholder customise-thumb" aria-hidden="true">
              {placeholderInitial(item)}
            </span>
          )}
          <div className="customise-title">
            <h2 id={titleId}>{item.name}</h2>
            {item.description && <p className="muted small">{item.description}</p>}
          </div>
          <button type="button" className="icon-btn" ref={closeRef} onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="sheet-body customise-body">
          {groups.map((group) => {
            const size = SIZE_GROUP.test(group.name);
            const inGroup = group.options.filter((o) => chosen.includes(o.id)).length;
            const missing = problem && problem.group && problem.group.id === group.id && problem.reason === "missing";
            return (
              <fieldset key={group.id} className={missing ? "option-group needs" : "option-group"}>
                <legend>
                  <span className="option-group-name">{group.name}</span>
                  {group.min > 0 ? (
                    <span className="option-req">Required</span>
                  ) : (
                    <span className="muted small">Optional</span>
                  )}
                  {group.type === "multi" && <span className="muted small"> · max {group.max}</span>}
                </legend>
                {group.type === "single" ? (
                  <div className="option-chips" role="radiogroup" aria-label={group.name}>
                    {group.options.map((option, index) => {
                      const on = chosen.includes(option.id);
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          className={`option-chip${on ? " on" : ""}${option.available ? "" : " sold"}`}
                          disabled={!option.available}
                          onClick={() => pickSingle(group, option)}
                        >
                          {on && <m.span layoutId={`chip-${group.id}`} className="option-chip-pill" aria-hidden="true" transition={tap} />}
                          {size && <CupIcon step={index} steps={group.options.length} />}
                          <span className="option-chip-name">{option.name}</span>
                          {option.available ? (
                            option.priceDeltaCents !== 0 && <span className="option-delta">{delta(option.priceDeltaCents)}</span>
                          ) : (
                            <span className="option-sold">Sold out</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <ul className="option-checks">
                    {group.options.map((option) => {
                      const on = chosen.includes(option.id);
                      const full = !on && inGroup >= group.max;
                      return (
                        <li key={option.id}>
                          <label className={`option-check${option.available ? "" : " sold"}`}>
                            <input type="checkbox" checked={on} disabled={!option.available || full} onChange={() => toggleMulti(group, option)} />
                            <span className="option-chip-name">{option.name}</span>
                            {option.available ? (
                              option.priceDeltaCents !== 0 && <span className="option-delta">{delta(option.priceDeltaCents)}</span>
                            ) : (
                              <span className="option-sold">Sold out</span>
                            )}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </fieldset>
            );
          })}

          <label className="field customise-note">
            <span>Note for the kitchen (optional)</span>
            <input type="text" maxLength={120} autoComplete="off" placeholder="e.g. extra hot" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>

        <footer className="sheet-foot customise-foot">
          <div className="stepper" role="group" aria-label="Quantity">
            <button type="button" onClick={() => setQty((n) => Math.max(1, n - 1))} disabled={qty <= 1} aria-label="One fewer">
              −
            </button>
            <span aria-live="polite">{qty}</span>
            <button type="button" onClick={() => setQty((n) => Math.min(MAX_QTY, n + 1))} disabled={qty >= MAX_QTY} aria-label="One more">
              +
            </button>
          </div>
          <button
            type="button"
            className="btn primary customise-add"
            disabled={Boolean(problem)}
            onClick={(event) => onSave({ optionIds: [...chosen].sort((a, b) => a - b), qty, note: note.trim() }, event.currentTarget)}
          >
            {buttonLabel || (
              <>
                {editing ? "Update" : "Add to order"} ·{" "}
                <span aria-live="polite" aria-atomic="true">
                  <Roll value={total} text={money(total)} />
                </span>
              </>
            )}
          </button>
        </footer>
      </m.div>
    </m.div>
  );
}
