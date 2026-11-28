import { useEffect } from "react";

// The bare domain. One deployment serves many cafés, and a guest only ever reaches theirs through its
// own QR code (/c/<café>/…). So this page doesn't look any café up, doesn't open one by default (the
// oldest café may have no menu at all), and never lists them: it just tells a guest what to do.
export default function DefaultCafe() {
  useEffect(() => {
    document.title = "Corner Cup · Order from your table";
  }, []);

  return (
    <main className="home-page">
      <div className="home-card">
        <span className="brand-mark" aria-hidden="true">
          ☕
        </span>
        <h1>Corner Cup</h1>
        <p className="home-lede">Order from your phone, straight to the kitchen.</p>
        <div className="home-scan">
          <svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 16V8a2 2 0 0 1 2-2h8M32 6h8a2 2 0 0 1 2 2v8M42 32v8a2 2 0 0 1-2 2h-8M16 42H8a2 2 0 0 1-2-2v-8" />
            <rect x="14" y="14" width="8" height="8" rx="1" />
            <rect x="26" y="14" width="8" height="8" rx="1" />
            <rect x="14" y="26" width="8" height="8" rx="1" />
            <path d="M26 26h3v3M34 26v8h-8" />
          </svg>
          <p>
            <strong>Scan the QR code at your café</strong>
            <br />
            It&apos;s on your table or at the counter, and opens that café&apos;s menu.
          </p>
        </div>
        <p className="muted small">No app to install. If you can&apos;t find the code, ask a member of staff.</p>
      </div>
    </main>
  );
}
