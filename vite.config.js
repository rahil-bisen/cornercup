import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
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
});
