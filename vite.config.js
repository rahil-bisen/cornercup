import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // scripts/prerender.mjs reads it to link the homepage chunk's stylesheet into dist/home.html.
    manifest: true,
  },
});
