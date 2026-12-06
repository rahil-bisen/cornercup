import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";

// The release a browser error is filed under: SENTRY_RELEASE if set, else the commit it was built from.
function release() {
  if (process.env.SENTRY_RELEASE) return process.env.SENTRY_RELEASE;
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "dev";
  }
}

export default defineConfig(({ isSsrBuild }) => {
  const RELEASE = release();
  // Source maps go to Sentry only when a build has SENTRY_AUTH_TOKEN (never in client code): they are
  // "hidden" (no comment in the bundles) and deleted from dist after upload, so they are never served.
  const uploadMaps = Boolean(process.env.SENTRY_AUTH_TOKEN) && !isSsrBuild;
  return {
    define: { __SENTRY_RELEASE__: JSON.stringify(RELEASE) },
    plugins: [
      react(),
      uploadMaps &&
        sentryVitePlugin({
          org: process.env.SENTRY_ORG,
          project: process.env.SENTRY_PROJECT,
          authToken: process.env.SENTRY_AUTH_TOKEN,
          release: { name: RELEASE },
          sourcemaps: { filesToDeleteAfterUpload: ["dist/**/*.map"] },
          telemetry: false,
        }),
    ],
    build: {
      outDir: "dist",
      emptyOutDir: true,
      sourcemap: uploadMaps ? "hidden" : false,
      // scripts/prerender.mjs reads it to link each prerendered page's stylesheet and script.
      manifest: true,
      rollupOptions: {
        input: {
          main: "index.html",
          // The static CornerQR pages (src/seo): their stylesheet, and the free generator's own script.
          seo: "src/seo/styles.js",
          tool: "src/seo/tool.js",
        },
      },
    },
  };
});
