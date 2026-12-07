import { parse } from "@babel/parser";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { tagJsx } from "./hpt-loc.mjs";

const SRC = "/app/src/";

const hptLoc: Plugin = {
  name: "hpt-loc",
  enforce: "pre",
  transform(code, id) {
    const file = id.split("?")[0] ?? "";
    if (!(file.startsWith(SRC) && /\.[jt]sx$/.test(file))) {
      return null;
    }
    const rel = `src/${file.slice(SRC.length)}`;
    return { code: tagJsx(code, rel, parse), map: null };
  },
};

// Static build served by HPT from a sub-path, so every URL is relative.
export default defineConfig({
  base: "./",
  // The project root may be read-only for the build user: keep caches in /tmp.
  cacheDir: "/tmp/vite-cache",
  clearScreen: false,
  plugins: [hptLoc, react(), tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    reportCompressedSize: false,
  },
});
