// The guest's location for the café's "are you here?" check. Asked at most once per browser session
// (sessionStorage), so adding more items never asks again. Only the raw fix goes to the server, which
// decides; it stores the verdict and a rounded distance, never these numbers.
export const LOCATION_REASON = "We check you're at the café so only real orders reach the kitchen. Your location is not saved.";

const key = (slug) => `cq_location:${slug || "cafe"}`;

// Mirrors the server: online UPI orders are only checked when the café asks for "all orders".
export function locationCheckApplies(config, payOnline) {
  const check = config && config.location ? config.location.check : "off";
  return check === "all_orders" || (check === "pay_at_counter_only" && !payOnline);
}

function readCached(slug) {
  try {
    return JSON.parse(sessionStorage.getItem(key(slug)) || "null");
  } catch {
    return null;
  }
}

// Resolves to the order-body fields: { location: { lat, lng, accuracy } }, or a denied/unavailable flag.
export async function guestLocation(slug) {
  const cached = readCached(slug);
  if (cached) return cached;
  const fields = await freshLocation();
  try {
    sessionStorage.setItem(key(slug), JSON.stringify(fields));
  } catch {
    /* not cached: the next order asks again */
  }
  return fields;
}

// One uncached reading, also used by the owner's "Use my current location" and "Test" buttons.
export function freshLocation() {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ locationUnavailable: true });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ location: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy } }),
      (err) => resolve(err && err.code === 1 ? { locationDenied: true } : { locationUnavailable: true }),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  });
}

// After the server turned the order away, ask afresh next time (the guest may have turned location on).
export function forgetGuestLocation(slug) {
  try {
    sessionStorage.removeItem(key(slug));
  } catch {
    /* nothing cached */
  }
}
