import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userId: "" as string }));

vi.mock("@/server/auth/auth", () => ({
  auth: vi.fn(async () =>
    mocks.userId ? { user: { id: mocks.userId } } : null,
  ),
}));

import { GET as connectStatus } from "@/app/api/chats/[chatId]/connect-status/route";
import { POST as deploy } from "@/app/api/chats/[chatId]/deploy/route";
import { GET as download } from "@/app/api/chats/[chatId]/download/route";
import { POST as duplicate } from "@/app/api/chats/[chatId]/duplicate/route";
import { POST as migrate } from "@/app/api/chats/[chatId]/migrate/route";
import { POST as project } from "@/app/api/chats/[chatId]/project/route";
import { POST as resolve } from "@/app/api/chats/[chatId]/resolve/route";
import { POST as restore } from "@/app/api/chats/[chatId]/restore/route";
import { createChat } from "@/server/db/queries/hpt-store";
import { createTestUser, resetDb } from "@/test/db";

const SRC = join(process.cwd(), "src");

// Client UI (src/features, src/components, src/hooks) still carries the v0
// key flow until Task 12 removes it, so the forbidden-string scan covers only
// the server, API routes, shared lib and the app pages for now.
const STRING_SCAN_DIRS = ["server", "lib", "app"];

const STATIC_REF =
  /(?:^|[;\n}])\s*(import|export)\b([^;'"`]*?)\bfrom\s*(['"])v0(?:\/[^'"]*)?\3/g;
const SIDE_EFFECT_REF = /(?:^|[;\n}])\s*import\s*(['"])v0(?:\/[^'"]*)?\1/g;
const DYNAMIC_REF = /\b(?:import|require)\s*\(\s*(['"`])v0(?:\/[^'"`]*)?\1/g;

function isTypeOnlyClause(clause: string): boolean {
  if (/^type\s/.test(clause)) {
    return true;
  }
  if (!(clause.startsWith("{") && clause.endsWith("}"))) {
    return false;
  }
  const specifiers = clause
    .slice(1, -1)
    .split(",")
    .map((specifier) => specifier.trim())
    .filter(Boolean);
  return specifiers.length > 0 && specifiers.every((s) => /^type\s/.test(s));
}

/**
 * Returns every reference to the `v0` package (or a `v0/...` subpath) that is
 * not type-only. Covers static imports, re-exports, side-effect imports,
 * dynamic import() and require(). Comments are stripped first. Known
 * limitation: a string literal that itself contains a dynamic `import("v0")`
 * or `require("v0")` call is reported as a violation.
 */
function findV0Violations(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\w'"`])\/\/[^\n]*/g, "$1");
  const found: string[] = [];
  for (const match of code.matchAll(STATIC_REF)) {
    if (!isTypeOnlyClause((match[2] ?? "").trim())) {
      found.push(match[0].trim());
    }
  }
  for (const match of code.matchAll(SIDE_EFFECT_REF)) {
    found.push(match[0].trim());
  }
  for (const match of code.matchAll(DYNAMIC_REF)) {
    found.push(match[0].trim());
  }
  return found;
}

// Runtime uses of the v0 package that are deliberate. v0-messages.ts uses the
// pure stream parser (readV0Stream) on the client to read HPT's own
// v0-format stream; it makes no network call. Task 12 reviews it.
const ALLOWED_RUNTIME_V0_FILES = new Set([
  join("features", "chat", "lib", "v0-messages.ts"),
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function scan(dirs: string[]): string[] {
  return dirs
    .flatMap((dir) => sourceFiles(join(SRC, dir)))
    .filter((file) => relative(SRC, file).split(sep)[0] !== "test");
}

describe("no v0 runtime", () => {
  it("never mentions the v0 API url or key variables", () => {
    const offenders = scan(STRING_SCAN_DIRS).filter((file) =>
      /api\.v0\.dev|V0_API_KEY|V0_API_URL/.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((f) => relative(SRC, f))).toEqual([]);
  });

  it("imports the v0 package for types only", () => {
    const offenders: string[] = [];
    for (const file of scan([
      "server",
      "lib",
      "app",
      "features",
      "components",
    ])) {
      if (ALLOWED_RUNTIME_V0_FILES.has(relative(SRC, file))) {
        continue;
      }
      for (const violation of findV0Violations(readFileSync(file, "utf8"))) {
        offenders.push(`${relative(SRC, file)}: ${violation}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("findV0Violations", () => {
  const violations: [string, string][] = [
    ["value import", 'import { createV0Client } from "v0";'],
    ["mixed list", 'import { type Chat, createV0Client } from "v0";'],
    ["default + named", 'import Def, { createV0Client } from "v0";'],
    ["default", 'import v0 from "v0";'],
    ["namespace", 'import * as v0 from "v0";'],
    ["side effect", 'import "v0";'],
    ["empty list", 'import {} from "v0";'],
    ["re-export value", 'export { createV0Client } from "v0";'],
    ["export star", 'export * from "v0";'],
    ["dynamic import", 'const m = await import("v0");'],
    ["require", 'const m = require("v0");'],
    ["single quotes", "import { createV0Client } from 'v0';"],
    ["subpath", 'import { x } from "v0/sdk";'],
    ["no semicolons", 'import a from "a"\nimport { x } from "v0"\n'],
    ["multi-line list", 'import {\n  type A,\n  b,\n} from "v0";'],
  ];
  const allowed: [string, string][] = [
    ["import type", 'import type { Chat } from "v0";'],
    ["type specifiers", 'import { type Chat, type Message } from "v0";'],
    [
      "multi-line type specifiers",
      'import {\n  type A,\n  type B,\n} from "v0";',
    ],
    ["export type", 'export type { X } from "v0";'],
    ["other package", 'import { createV0Client } from "v0-other";'],
    ["line comment", '// import { x } from "v0";\nconst a = 1;'],
    ["block comment", '/* import { x } from "v0"; */\nconst a = 1;'],
  ];

  it.each(violations)("flags %s", (_name, source) => {
    expect(findV0Violations(source)).not.toEqual([]);
  });

  it.each(allowed)("allows %s", (_name, source) => {
    expect(findV0Violations(source)).toEqual([]);
  });
});

describe("disabled routes", () => {
  const routes = {
    restore,
    duplicate,
    deploy,
    migrate,
    "connect-status": connectStatus,
    project,
    download,
    resolve,
  };
  const ctx = (chatId: string) => ({ params: Promise.resolve({ chatId }) });
  const call = (name: string, handler: (typeof routes)[keyof typeof routes]) =>
    handler(
      new Request(`http://localhost/api/chats/x/${name}`, {
        method:
          name === "connect-status" || name === "download" ? "GET" : "POST",
      }),
      ctx("00000000-0000-4000-8000-000000000000"),
    );

  beforeEach(async () => {
    await resetDb();
    mocks.userId = "";
  });

  it.each(Object.entries(routes))(
    "%s answers 401 when signed out",
    async (name, handler) => {
      expect((await call(name, handler)).status).toBe(401);
    },
  );

  it.each(Object.entries(routes))(
    "%s answers 501 for the chat owner",
    async (name, handler) => {
      mocks.userId = await createTestUser();
      const chat = await createChat(mocks.userId);
      const request = new Request(
        `http://localhost/api/chats/${chat.id}/${name}`,
        {
          method:
            name === "connect-status" || name === "download" ? "GET" : "POST",
        },
      );
      const res = await handler(request, ctx(chat.id));
      expect(res.status).toBe(501);
      expect((await res.json()).message).toBe("Not available in HPT yet");
    },
  );
});
