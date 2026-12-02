import { useLayoutEffect } from "react";
import "./intro.css";
import { playIntro } from "./intro.js";

// Mount once on the homepage. Plays the QR intro on the first visit of each browser session.
export default function Intro() {
  useLayoutEffect(() => {
    const html = document.documentElement;
    // Scripts took so long that the cover already lifted: the visitor is reading, so don't cover again.
    if (html.classList.contains("cq-intro-wait") && performance.now() > 4000) sessionStorage.setItem("cq_intro", "1");
    const run = playIntro();
    html.classList.remove("cq-intro-wait");
    return () => run.destroy();
  }, []);
  return null;
}
