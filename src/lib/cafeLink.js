import { SLUG } from "../../worker/routes.js";

const SLUG_ONLY = new RegExp(`^${SLUG}$`);

// What an owner types to find their sign-in page: the slug ("chai-kona") or any café link they have
// ("cornerqr.in/c/chai-kona/menu"). Returns the slug, or null when it is not a valid one.
export function slugFromLink(input) {
  const text = String(input || "").trim().toLowerCase();
  const inLink = text.match(/\/c\/([^/?#\s]+)/);
  const slug = inLink ? inLink[1] : text.replace(/\/+$/, "");
  return SLUG_ONLY.test(slug) ? slug : null;
}
