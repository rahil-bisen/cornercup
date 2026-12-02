import { useEffect, useLayoutEffect } from "react";
import "./intro.css";
import { playIntro } from "./intro.js";

// React 18 warns about useLayoutEffect while prerendering; on the client it runs before paint.
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

// Mount once on the homepage. Plays the QR intro on the first visit of each browser session.
export default function Intro() {
  useBeforePaint(() => {
    const run = playIntro();
    return () => run.destroy();
  }, []);
  return null;
}
