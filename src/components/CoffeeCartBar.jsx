import "./coffee-cart-bar.css";

// Cart bar that fills with see-through coffee as items are added. The liquid keeps gently
// moving, and the bar floats. Text stays dark ink, readable through the light coffee.
const level = (count) => Math.min(0.94, 1 - Math.pow(0.72, count)); // 1→28%, 3→63%, 6→86%

export default function CoffeeCartBar({ count, onClick, children }) {
  return (
    <button type="button" className="cart-bar ccb" style={{ "--lvl": level(count) }} onClick={onClick}>
      <span className="ccb-liquid" aria-hidden="true">
        <span className="ccb-bob">
          <svg className="ccb-wave ccb-back" viewBox="0 0 200 12" preserveAspectRatio="none"><path d="M0 6 Q12.5 0 25 6 T50 6 T75 6 T100 6 T125 6 T150 6 T175 6 T200 6 V12 H0Z" /></svg>
          {/* key restarts the slosh + bubbles every time the count changes */}
          <span key={count} className="ccb-slosh">
            <svg className="ccb-wave" viewBox="0 0 200 12" preserveAspectRatio="none"><path d="M0 6 Q12.5 0 25 6 T50 6 T75 6 T100 6 T125 6 T150 6 T175 6 T200 6 V12 H0Z" /></svg>
            <i /><i /><i />
          </span>
        </span>
      </span>
      <span className="ccb-row">{children}</span>
    </button>
  );
}
