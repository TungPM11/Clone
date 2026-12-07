import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The plugin UI shares the server's API types (src/features/plugins/lib/types.ts)
// and rules (src/lib/plugins/rules.ts). Server modules may only be reached
// through type-only imports, which TypeScript erases: a value import would
// drag server-only code into the browser bundle.

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const SERVER_IMPORT =
  /\b(import|export)\s+(type\s+)?(?:[^;]*?\s+from\s+)?"@\/server[^"]*"/g;

describe("plugin client code", () => {
  it("reaches server modules through type-only imports only", () => {
    const offenders: string[] = [];
    let typeImports = 0;
    for (const file of sourceFiles(ROOT)) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(SERVER_IMPORT)) {
        if (match[2]) {
          typeImports += 1;
        } else {
          offenders.push(`${relative(ROOT, file)}: ${match[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
    expect(typeImports).toBeGreaterThan(0);
  });
});
