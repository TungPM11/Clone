import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "server-only": src("./src/test/server-only-stub.ts"),
      "@": src("./src"),
    },
  },
  test: {
    environment: "node",
    env: { NODE_ENV: "test" },
    include: ["src/**/*.test.ts"],
    passWithNoTests: true,
  },
});
