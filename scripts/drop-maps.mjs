// Source maps go to Sentry during `vite build` (vite.config.js) and must never be served. The Sentry
// plugin deletes them after a good upload; this removes any left behind by a failed one.
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const maps = readdirSync("dist", { recursive: true }).filter((file) => String(file).endsWith(".map"));
for (const file of maps) rmSync(join("dist", String(file)));
if (maps.length) console.log(`Removed ${maps.length} source map(s) from dist`);
