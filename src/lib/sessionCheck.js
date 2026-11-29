import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";

// Staff screens (the owner board and the operator console) ask the server whether their session is
// still alive: once when they open, then every ten minutes, which also renews the board's session.
//
// Only an answer that says "not signed in" ends the session: 401 or 403. A timeout, a 5xx while the
// Worker is starting or busy, or a dropped connection says nothing about the session, so the screen
// stays signed in, shows that it is reconnecting, and tries again after 5 s, 15 s, 30 s, then every
// minute. Signing a busy café's tablet out because one request timed out would cost them orders.
export function isSignedOut(error) {
  return Boolean(error) && (error.status === 401 || error.status === 403);
}

export const RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000];
export const REFRESH_MS = 10 * 60 * 1000;

export function retryDelay(attempt, delays = RETRY_DELAYS_MS) {
  return delays[Math.min(Math.max(0, attempt), delays.length - 1)];
}

// `onPayload` receives each successful answer (the screens read their CSRF token from it).
export function useSessionCheck(path, onPayload, { refreshMs = REFRESH_MS, delays = RETRY_DELAYS_MS } = {}) {
  const [session, setSession] = useState("checking");
  const [reconnecting, setReconnecting] = useState(false);
  const onPayloadRef = useRef(onPayload);
  onPayloadRef.current = onPayload;
  // Read through a ref, so a caller passing a fresh array on each render doesn't restart the check.
  const delaysRef = useRef(delays);
  delaysRef.current = delays;

  // The first check, retried until the server gives a real answer either way.
  useEffect(() => {
    let alive = true;
    let timer = null;
    let attempt = 0;
    const check = () => {
      api(path)
        .then((payload) => {
          if (!alive) return;
          if (onPayloadRef.current) onPayloadRef.current(payload);
          setReconnecting(false);
          setSession("in");
        })
        .catch((error) => {
          if (!alive) return;
          if (isSignedOut(error)) {
            setReconnecting(false);
            setSession((current) => (current === "checking" ? "out" : current));
            return;
          }
          setReconnecting(true);
          timer = setTimeout(check, retryDelay(attempt, delaysRef.current));
          attempt += 1;
        });
    };
    check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path]);

  // While signed in: refresh every ten minutes, and retry sooner after a failure that isn't a sign-out.
  useEffect(() => {
    if (session !== "in") return undefined;
    let alive = true;
    let timer = null;
    let attempt = 0;
    const schedule = (ms) => {
      timer = setTimeout(run, ms);
    };
    const run = () => {
      api(path)
        .then((payload) => {
          if (!alive) return;
          if (onPayloadRef.current) onPayloadRef.current(payload);
          setReconnecting(false);
          attempt = 0;
          schedule(refreshMs);
        })
        .catch((error) => {
          if (!alive) return;
          if (isSignedOut(error)) {
            // The session was revoked or expired: drop back to sign-in instead of polling a dead one.
            setReconnecting(false);
            setSession("out");
            return;
          }
          setReconnecting(true);
          schedule(retryDelay(attempt, delaysRef.current));
          attempt += 1;
        });
    };
    schedule(refreshMs);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [session, path, refreshMs]);

  return { session, setSession, reconnecting };
}
