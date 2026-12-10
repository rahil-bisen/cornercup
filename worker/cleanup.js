// Hourly purge of rows the code already treats as dead, so short-lived tables never pile up.
// Each condition mirrors how the code reads that table; nothing here touches orders, order lines,
// customers, stamps or checkout claims (sales history, and claims are what stop a retried checkout
// from placing a second order). Batched by rowid, within a time budget; the rest go next hour.
import { SESSION_ABSOLUTE_MAX_MS } from "./session.js";

const PURGE_BATCH = 500;
export const PURGE_BUDGET_MS = 20_000;
// Win-back stats count every code sent in the last 90 days (loyalty.js winbackStats).
const WINBACK_STATS_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

// [table, condition]. ?1 = now (ms), ?2 = oldest live owner-session start (ms), ?3 = now (ISO),
// ?4 = oldest win-back send the stats still count (ISO).
export const PURGES = [
  ["rate_limits", "expires <= ?1"], // the window is over (api.js prunes the same way)
  ["csrf_tokens", "expires <= ?1"], // verifyCsrf refuses these as 'expired'
  ["operator_sessions", "expires < ?1"], // as the operator sign-in prunes them
  ["owner_sessions", "expires <= ?1 OR created <= ?2"], // idle window or absolute cap (session.js)
  ["owner_login_states", "expires <= ?1"], // a sign-in only redeems a state with expires > now
  ["owner_totp_challenges", "expires <= ?1"], // the 2FA step prunes the same way
  ["owner_claims", "expires <= ?1"], // every read needs expires > now
  ["provider_revocations", "expires <= ?1"], // the drain stops retrying after 24 hours
  // A sent offer nobody used, expired, and older than the stats window. Unsent codes belong to the
  // daily list builder; used ones are history.
  ["winback_codes", "used_at IS NULL AND sent_at IS NOT NULL AND expires_at < ?3 AND sent_at < ?4"],
];

export async function purgeExpiredRows(env, nowMs = Date.now(), { budgetMs = PURGE_BUDGET_MS, clock = Date.now } = {}) {
  const started = clock();
  const binds = [nowMs, nowMs - SESSION_ABSOLUTE_MAX_MS, new Date(nowMs).toISOString(), new Date(nowMs - WINBACK_STATS_DAYS * DAY_MS).toISOString()];
  const deleted = {};
  let finished = true;
  for (const [table, where] of PURGES) {
    deleted[table] = 0;
    try {
      for (;;) {
        if (clock() - started >= budgetMs) {
          finished = false;
          break;
        }
        const result = await env.DB.prepare(
          `DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${PURGE_BATCH})`
        )
          // SQLite counts parameters up to the highest ?N used, so bind exactly that many.
          .bind(...binds.slice(0, Math.max(...where.match(/\?\d/g).map((p) => Number(p[1])))))
          .run();
        const changes = Number(result && result.meta && result.meta.changes) || 0;
        deleted[table] += changes;
        if (changes < PURGE_BATCH) break;
      }
    } catch (err) {
      // One table failing must not stop the others.
      console.error("Purge failed", { table, error: err && err.message ? err.message : String(err) });
    }
    if (!finished) break;
  }
  const total = Object.values(deleted).reduce((a, b) => a + b, 0);
  console.log(`Purged expired rows${finished ? "" : " (time budget used up; the rest go next hour)"}`, { total, ...deleted, ms: clock() - started });
  return { total, deleted, finished };
}
