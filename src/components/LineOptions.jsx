// An order line's chosen options. Plain: "Large · Oat · Extra shot" in small text (receipt), defaults left out.
// Ticket: the kitchen's version, where every choice that isn't the group's default is a bold, coloured
// capital tag (OAT, NO SUGAR, EXTRA SHOT) that can be read across a counter.
export default function LineOptions({ options, ticket = false }) {
  if (!options || options.length === 0) return null;
  if (!ticket) {
    const text = options.filter((o) => o.key !== false).map((o) => o.name).join(" · ");
    return text ? <span className="line-options">{text}</span> : null;
  }
  return (
    <span className="ticket-options">
      {options.map((o, i) =>
        o.key ? (
          <strong key={i} className="ticket-mod">
            {o.name}
          </strong>
        ) : (
          <span key={i} className="ticket-plain">
            {o.name}
          </span>
        )
      )}
    </span>
  );
}
