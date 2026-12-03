// "Your usual": the guest's most ordered item-and-options here (by the number saved on this device),
// as one tap at the top of the menu. The server sends only ids and the item's name; this checks them
// against today's menu. If a choice is sold out or gone, the tap opens the customise sheet instead.
import { useEffect, useState } from "react";
import { api } from "../lib/api.js";
import { money } from "../lib/money.js";
import { choiceProblem, chosenOptions, itemGroups, optionsSummary, unitPrice } from "../lib/cartLines.js";

export default function UsualCard({ phone, itemsById, groupsById, onAdd, onCustomise }) {
  const [usual, setUsual] = useState(null);
  useEffect(() => {
    let live = true;
    api("/api/loyalty/usual", { method: "POST", body: JSON.stringify({ phone }) })
      .then((reply) => live && setUsual(reply.usual || null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [phone]);

  if (!usual) return null;
  const item = itemsById.get(usual.itemId);
  if (!item || !item.available) return null;
  const groups = itemGroups(item, groupsById);
  const problem = groups.length || usual.optionIds.length ? choiceProblem(groups, usual.optionIds) : null;
  const options = chosenOptions(groups, usual.optionIds);
  const price = unitPrice(item, groups, usual.optionIds);

  return (
    <div className="usual-card">
      <span className="usual-text">
        <span className="eyebrow">Your usual</span>
        <strong>{item.name}</strong>
        {optionsSummary(options) && <span className="line-options">{optionsSummary(options)}</span>}
      </span>
      <span className="usual-price">{money(price)}</span>
      <button
        type="button"
        className="btn primary small-btn"
        onClick={(event) => (problem ? onCustomise(item, usual.optionIds) : onAdd(item, usual.optionIds, event.currentTarget))}
        aria-label={problem ? `Choose options for your usual ${item.name}` : `Add your usual ${item.name}`}
      >
        {problem ? "Choose" : "Add"}
      </button>
    </div>
  );
}
