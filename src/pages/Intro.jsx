import { useLayoutEffect } from "react";
import "./intro.css";
import { playIntro } from "./intro.js";

// Mount once on the homepage. Plays the QR intro on the first visit of each browser session.
export default function Intro() {
  useLayoutEffect(() => {
    const run = playIntro();
    return () => run.destroy();
  }, []);
  return null;
}
