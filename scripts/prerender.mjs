#!/usr/bin/env node
// After `vite build` and `vite build --ssr src/entry-server.jsx`: renders the homepage to static HTML and
// writes dist/home.html, which the Worker serves for "/" (worker/index.js). It is dist/index.html with
//   - the rendered homepage inside <div id="root">, so crawlers and slow phones see the real page;
//   - the homepage's own stylesheet linked and its script preloaded, so the static HTML is styled
//     straight away instead of waiting for the lazy chunk;
//   - public/intro-gate.js, which covers the page until the intro starts.
// dist/index.html itself stays the empty shell every other page loads.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const template = readFileSync(path.join(dist, "index.html"), "utf8");
const manifest = JSON.parse(readFileSync(path.join(dist, ".vite", "manifest.json"), "utf8"));
const { render } = await import(pathToFileURL(path.join(root, "dist-ssr", "entry-server.js")).href);

const home = manifest["src/pages/Home.jsx"];
if (!home) throw new Error("The build manifest has no entry for src/pages/Home.jsx");
const css = new Set();
const collect = (key) => {
  const chunk = manifest[key];
  for (const file of (chunk && chunk.css) || []) css.add(file);
  for (const imported of (chunk && chunk.imports) || []) collect(imported);
};
collect("src/pages/Home.jsx");

const head = [
  // Blocking on purpose: it must run before the first paint.
  `<script src="/intro-gate.js"></script>`,
  ...[...css].map((file) => `<link rel="stylesheet" crossorigin href="/${file}">`),
  `<link rel="modulepreload" crossorigin href="/${home.file}">`,
].join("\n    ");

// React warns once per router <Link> that useLayoutEffect does nothing on the server; that is expected
// here (the effect runs after hydration), so drop just that warning to keep the build log readable.
const consoleError = console.error;
console.error = (message, ...rest) => {
  if (typeof message === "string" && message.includes("useLayoutEffect does nothing on the server")) return;
  consoleError(message, ...rest);
};
const markup = render();
console.error = consoleError;
if (!template.includes('<div id="root"></div>')) throw new Error('dist/index.html has no empty <div id="root"></div>');
const html = template
  .replace("</head>", `    ${head}\n  </head>`)
  .replace('<div id="root"></div>', `<div id="root">${markup}</div>`);
writeFileSync(path.join(dist, "home.html"), html);
console.log(`dist/home.html: homepage prerendered (${(markup.length / 1024).toFixed(1)} KB of HTML, ${css.size} stylesheet(s))`);
