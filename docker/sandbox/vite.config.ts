import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Static build served by HPT from a sub-path, so every URL is relative.
export default defineConfig({
  base: "./",
  // The project root may be read-only for the build user: keep caches in /tmp.
  cacheDir: "/tmp/vite-cache",
  clearScreen: false,
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    reportCompressedSize: false,
  },
});
