// The guest side of the stamp card and win-back offers: the card on the menu, its "How it works" sheet,
// the cart section (number, reward, offer, consent) and the line on the paid screen. The server decides
// everything; these only show what it said. The phone number never leaves this device except in the
// body of a request to this café.
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { cleanMobile } from "../lib/upiPoll.js";
import { money } from "../lib/money.js";

function Dots({ stamps, needed }) {
  const filled = Math.min(stamps, needed);
  return (
    <span className="stamp-dots" aria-hidden="true">
      {Array.from({ length: needed }, (_, i) => (
        <span key={i} className={i < filled ? "stamp-dot on" : "stamp-dot"} />
      ))}
    </span>
  );
}

// "☕ 7/10 stamps · 3 more for a free Cappuccino"
export function StampCard({ card, onOpen }) {
  if (!card || !card.enabled || !card.reward) return null;
  const left = Math.max(0, card.needed - card.stamps);
  return (
    <button type="button" className="stamp-card" onClick={onOpen} aria-haspopup="dialog">
      <span className="stamp-card-text">
        <strong>
          <span aria-hidden="true">☕ </span>
          {Math.min(card.stamps, card.needed)}/{card.needed} stamps
        </strong>
        <span className="muted small">
          {left === 0 ? `🎉 Your ${card.reward.label} is ready` : `${left} more for a ${card.reward.label}`}
        </span>
      </span>
      <Dots stamps={card.stamps} needed={card.needed} />
    </button>
  );
}

export function HowItWorks({ open, onClose, card, cafeName, offers }) {
  const closeRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    if (closeRef.current) closeRef.current.focus();
    const onKey = (event) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open || !card) return null;
  return (
    <div className="sheet-backdrop" role="presentation" onClick={onClose}>
      <div className="sheet how-sheet" role="dialog" aria-modal="true" aria-labelledby="how-title" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <div>
            <p className="eyebrow">{cafeName} stamp card</p>
            <h2 id="how-title">How it works</h2>
          </div>
          <button type="button" className="icon-btn" ref={closeRef} onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="sheet-body">
          <Dots stamps={card.stamps} needed={card.needed} />
          <ol className="how-steps">
            <li>Every paid order with your mobile number earns a stamp.</li>
            <li>
              Collect {card.needed} stamps and your next order gets a {card.reward ? card.reward.label : "reward"}: tap
              &ldquo;Use your {card.reward ? card.reward.label : "reward"}&rdquo; in your cart.
            </li>
            <li>
              One reward a day. Stamps last {card.expiryMonths} {card.expiryMonths === 1 ? "month" : "months"} from the day you earn them.
            </li>
            {offers && <li>Tick &ldquo;Send me offers&rdquo; at checkout if you&apos;d like the odd WhatsApp offer. Reply STOP any time.</li>}
          </ol>
          <p className="muted small">
            Your number is kept by {cafeName} only for your stamps (and offers, if you ask for them). See our privacy policy to have it
            deleted.
          </p>
        </div>
      </div>
    </div>
  );
}

// The cart's discount lines, as the server will write them (it re-checks every one).
export function loyaltyCartLines({ card, useReward, offer, subtotalCents }) {
  const lines = [];
  if (useReward && card && card.canRedeem && card.reward) {
    if (card.reward.type === "amount") {
      lines.push({ key: "reward", name: "Loyalty reward", priceCents: -Math.min(card.reward.amountCents, subtotalCents - 100) });
    } else {
      lines.push({ key: "reward", name: `${card.reward.label.replace(/^free /, "")} (your reward)`, priceCents: 0 });
    }
  } else if (offer) {
    lines.push({ key: "offer", name: offer.code ? `Offer ${offer.code}` : "Welcome-back offer", priceCents: -Math.min(offer.amountCents, subtotalCents - 100) });
  }
  return lines.filter((line) => line.key === "reward" || line.priceCents < 0);
}

export function CartLoyalty({
  config,
  card,
  savedPhone,
  showPhoneField,
  phoneInput,
  onPhoneInput,
  useReward,
  onUseReward,
  autoOffer,
  typedOffer,
  onTypedOffer,
  optIn,
  onOptIn,
  cafeName,
}) {
  const [codeOpen, setCodeOpen] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [checking, setChecking] = useState(false);
  const settings = (config && config.loyalty) || {};
  if (!settings.enabled && !settings.offers) return null;
  const phone = savedPhone || cleanMobile(phoneInput);

  const applyCode = async () => {
    setCodeError("");
    setChecking(true);
    try {
      const { offer } = await api("/api/loyalty/code", { method: "POST", body: JSON.stringify({ code }) });
      onTypedOffer(offer);
      setCodeOpen(false);
    } catch (err) {
      setCodeError(err.message);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="cart-loyalty">
      {showPhoneField && settings.enabled && (
        <label className="field">
          <span>Add your number to collect stamps (optional)</span>
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            maxLength={16}
            placeholder="10-digit mobile"
            value={phoneInput}
            onChange={(e) => onPhoneInput(e.target.value)}
          />
        </label>
      )}

      {card && card.canRedeem && card.reward && (
        <label className="loyalty-toggle">
          <input type="checkbox" checked={useReward} onChange={(e) => onUseReward(e.target.checked)} />
          <span>
            <strong>Use your {card.reward.label}</strong>
            <span className="muted small"> · {card.needed} stamps</span>
          </span>
        </label>
      )}
      {card && !card.canRedeem && card.refusal && card.stamps >= card.needed && <p className="muted small">{card.refusal}</p>}

      {!useReward && autoOffer && !typedOffer && (
        <p className="loyalty-offer">🎁 Your {money(autoOffer.amountCents)} welcome-back offer is applied.</p>
      )}
      {!useReward && typedOffer && (
        <p className="loyalty-offer">
          🎁 Offer {typedOffer.code}: {money(typedOffer.amountCents)} off ·{" "}
          <button type="button" className="link-btn" onClick={() => onTypedOffer(null)}>
            Remove
          </button>
        </p>
      )}
      {settings.offers && !useReward && !autoOffer && !typedOffer && (
        codeOpen ? (
          <div className="loyalty-code">
            <label className="field">
              <span>Offer code</span>
              <input value={code} maxLength={12} autoCapitalize="characters" placeholder="CQ-4KX9" onChange={(e) => setCode(e.target.value)} />
            </label>
            <button type="button" className="btn small-btn" onClick={applyCode} disabled={checking || code.trim().length < 4}>
              {checking ? "Checking…" : "Apply"}
            </button>
            {codeError && (
              <p className="alert" role="alert">
                {codeError}
              </p>
            )}
          </div>
        ) : (
          <button type="button" className="link-btn" onClick={() => setCodeOpen(true)}>
            Have an offer code?
          </button>
        )
      )}

      {settings.offers && phone && !(card && card.optedIn) && (
        <label className="loyalty-consent">
          <input type="checkbox" checked={optIn} onChange={(e) => onOptIn(e.target.checked)} />
          <span>Send me offers from {cafeName} on WhatsApp</span>
        </label>
      )}
    </div>
  );
}

// "+1 stamp! 8/10", or "🎉 Your next Cappuccino is free" once the card is full.
export function PaidStamps({ loyalty }) {
  if (!loyalty || !loyalty.earned) return null;
  const full = loyalty.stamps >= loyalty.needed;
  const label = loyalty.rewardLabel || "reward";
  return (
    <div className="paid-stamps" role="status">
      <p>
        <strong>
          +{loyalty.earned} {loyalty.earned === 1 ? "stamp" : "stamps"}!
        </strong>{" "}
        {Math.min(loyalty.stamps, loyalty.needed)}/{loyalty.needed}
      </p>
      <Dots stamps={loyalty.stamps} needed={loyalty.needed} />
      {full && (
        <p className="paid-stamps-full">
          🎉 {label.startsWith("free ") ? `Your next ${label.slice(5)} is free` : `Your next order gets ${label}`}
        </p>
      )}
    </div>
  );
}
