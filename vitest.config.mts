import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { defineConfig } from "vitest/config";

const src = (path: string) => fileURLToPath(new URL(path, import.meta.url));

config({ path: [".env.local", ".env"], quiet: true });

// Tests never touch the dev database: use POSTGRES_URL_TEST when given,
// otherwise derive it from POSTGRES_URL by swapping the database name.
function testDatabaseUrl(): string | undefined {
  if (process.env.POSTGRES_URL_TEST) {
    return process.env.POSTGRES_URL_TEST;
  }
  if (!process.env.POSTGRES_URL) {
    return undefined;
  }
  const url = new URL(process.env.POSTGRES_URL);
  url.pathname = "/hpt_test";
  return url.toString();
}

export default defineConfig({
  resolve: {
    alias: {
      "server-only": src("./src/test/server-only-stub.ts"),
      "@": src("./src"),
    },
  },
  test: {
    environment: "node",
    env: { NODE_ENV: "test", POSTGRES_URL: testDatabaseUrl() ?? "" },
    include: ["src/**/*.test.ts"],
    passWithNoTests: true,
    // Database tests share one hpt_test database.
    fileParallelism: false,
  },
});
