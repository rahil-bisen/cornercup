// "Is this guest at the café?" A soft signal against prank and from-home orders. Phone GPS can be
// wrong indoors and can be faked, so it never decides alone: a paid (online UPI) order is accepted
// whatever the answer, and only pay-at-counter orders can be refused. Raw coordinates are only ever
// used here, in memory; an order keeps just the verdict and a distance rounded to 10 m.

export const LOCATION_MODES = ["off", "pay_at_counter_only", "all_orders"];
export const DEFAULT_RADIUS_M = 150;
export const MIN_RADIUS_M = 25;
export const MAX_RADIUS_M = 2000;
// A fix this vague is not worth more slack than this.
const MAX_ACCURACY_SLACK_M = 100;
// Accuracy is the browser's own estimate in metres. Beyond this it is not a location at all.
const MAX_ACCURACY_M = 100000;

export const OUTSIDE_MESSAGE = "You seem to be away from the café. Pay online with UPI to order, or ask our staff.";
export const NO_LOCATION_MESSAGE = "Turn on location, or pay online by UPI to place this order.";

const validLat = (v) => typeof v === "number" && Number.isFinite(v) && v >= -90 && v <= 90;
const validLng = (v) => typeof v === "number" && Number.isFinite(v) && v >= -180 && v <= 180;

// The café's saved point and mode. With no point saved the check is off, so existing cafés and any café
// that never set a location behave exactly as before.
export function cafeLocation(cafe) {
  const lat = cafe.location_lat == null ? null : Number(cafe.location_lat);
  const lng = cafe.location_lng == null ? null : Number(cafe.location_lng);
  const hasPoint = validLat(lat) && validLng(lng);
  const mode = LOCATION_MODES.includes(cafe.location_check) ? cafe.location_check : "pay_at_counter_only";
  const radius = Number(cafe.location_radius_m);
  return {
    lat: hasPoint ? lat : null,
    lng: hasPoint ? lng : null,
    radiusM: Number.isInteger(radius) && radius >= MIN_RADIUS_M && radius <= MAX_RADIUS_M ? radius : DEFAULT_RADIUS_M,
    mode,
    check: hasPoint ? mode : "off",
  };
}

export function checkApplies(check, paymentMethod) {
  return check === "all_orders" || (check === "pay_at_counter_only" && paymentMethod === "counter");
}

// The guest's raw fix from a request body. Only the numbers are trusted, never a verdict, and anything
// malformed is an error rather than "no location", so a broken or forged payload cannot slip through.
export function readGuestFix(body) {
  if (body.location !== undefined && body.location !== null) {
    const { lat, lng, accuracy } = body.location;
    if (!validLat(lat) || !validLng(lng)) return { error: "Your location couldn't be read. Please try again." };
    if (typeof accuracy !== "number" || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > MAX_ACCURACY_M) {
      return { error: "Your location couldn't be read. Please try again." };
    }
    return { fix: { lat, lng, accuracy } };
  }
  return { fix: null };
}

// Great-circle distance in metres.
export function distanceM(a, b) {
  const R = 6371008.8;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Inside when within the radius plus the fix's own uncertainty (capped), so a poor indoor fix at the
// door still counts as here.
export function judgeFix(place, fix) {
  const d = distanceM(place, fix);
  const inside = d <= place.radiusM + Math.min(fix.accuracy, MAX_ACCURACY_SLACK_M);
  return { verdict: inside ? "inside" : "outside", distanceM: Math.round(d / 10) * 10 };
}

// The whole decision for one order. Returns { error } for a malformed fix, { refuse, code, verdict }
// when a pay-at-counter order must not go through, or { verdict, distanceM } to store on the order.
export function locationDecision(place, body, paymentMethod) {
  const read = readGuestFix(body);
  if (read.error) return { error: read.error };
  if (!checkApplies(place.check, paymentMethod)) return { verdict: "skipped", distanceM: null };
  const counter = paymentMethod === "counter";
  if (!read.fix) {
    if (counter) return { refuse: NO_LOCATION_MESSAGE, code: "location_required", verdict: "denied" };
    return { verdict: "denied", distanceM: null };
  }
  const judged = judgeFix(place, read.fix);
  if (judged.verdict === "outside" && counter) return { refuse: OUTSIDE_MESSAGE, code: "location_outside", ...judged };
  return judged;
}
