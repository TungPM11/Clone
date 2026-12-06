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

// Strings that must not appear anywhere in src/ (outside tests): the v0 API
// endpoint and key variables, v0.app links and the v0 API key UI.
const FORBIDDEN_STRINGS = [
  "api.v0.dev",
  "V0_API_KEY",
  "V0_API_URL",
  "v0.app",
  "V0ApiKey",
  "v0_api_key",
  '"v0 API key"',
  "V0_KEYS_URL",
];

// The legacy users.v0_api_key_* columns stay in the Drizzle schema (no
// destructive migration), so only that file may name them.
const ALLOWED_FORBIDDEN_STRINGS: Record<string, readonly string[]> = {
  [join("server", "db", "schema.ts")]: ["v0_api_key"],
};

function findForbiddenStrings(source: string, file = ""): string[] {
  const allowed = ALLOWED_FORBIDDEN_STRINGS[file] ?? [];
  return FORBIDDEN_STRINGS.filter(
    (needle) => source.includes(needle) && !allowed.includes(needle),
  );
}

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

// Runtime uses of the v0 package that are deliberate, per file, by exact
// module specifier. v0-messages.ts uses the pure stream parser (readV0Stream)
// from "v0/browser" on the client to read HPT's own v0-format stream; it makes
// no network call. Any other v0 runtime reference in that file still fails.
const ALLOWED_RUNTIME_V0_SPECIFIERS: Record<string, readonly string[]> = {
  [join("features", "chat", "lib", "v0-messages.ts")]: ["v0/browser"],
};

function specifierOf(violation: string): string | undefined {
  return /(['"`])(v0(?:\/[^'"`]*)?)\1/.exec(violation)?.[2];
}

/** Violations in `file` (path relative to src) its allowlist does not cover. */
function disallowedV0Violations(file: string, source: string): string[] {
  const allowed = ALLOWED_RUNTIME_V0_SPECIFIERS[file] ?? [];
  return findV0Violations(source).filter((violation) => {
    const specifier = specifierOf(violation);
    return !(specifier && allowed.includes(specifier));
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const THIS_FILE = join("server", "hpt", "__tests__", "no-v0-runtime.test.ts");

/** Every .ts/.tsx file in src/ except __tests__ dirs, src/test/ and this file. */
function scanAll(): string[] {
  return sourceFiles(SRC).filter((file) => {
    const rel = relative(SRC, file);
    return rel.split(sep)[0] !== "test" && rel !== THIS_FILE;
  });
}

describe("no v0 runtime", () => {
  it("never mentions the v0 API, v0.app or the v0 API key in src", () => {
    const offenders: string[] = [];
    for (const file of scanAll()) {
      const rel = relative(SRC, file);
      for (const needle of findForbiddenStrings(
        readFileSync(file, "utf8"),
        rel,
      )) {
        offenders.push(`${rel}: ${needle}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("imports the v0 package for types only anywhere in src", () => {
    const offenders: string[] = [];
    for (const file of scanAll()) {
      const rel = relative(SRC, file);
      for (const violation of disallowedV0Violations(
        rel,
        readFileSync(file, "utf8"),
      )) {
        offenders.push(`${rel}: ${violation}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("scans the whole of src, including hooks, types and proxy.ts", () => {
    const files = scanAll().map((file) => relative(SRC, file));
    expect(files).toContain("proxy.ts");
    expect(files.some((f) => f.startsWith(`hooks${sep}`))).toBe(true);
    expect(files.some((f) => f.startsWith(`types${sep}`))).toBe(true);
    expect(files).not.toContain(THIS_FILE);
    expect(files.some((f) => f.split(sep).includes("__tests__"))).toBe(false);
    expect(files.some((f) => f.startsWith(`test${sep}`))).toBe(false);
  });
});

describe("findForbiddenStrings", () => {
  it.each([
    "https://api.v0.dev/v1",
    "process.env.V0_API_KEY",
    "V0_API_URL",
    'href="https://v0.app/chat/x"',
    "V0ApiKeyModal",
    "users.v0_api_key_encrypted",
    'label: "v0 API key"',
    "V0_KEYS_URL",
  ])("flags %s", (source) => {
    expect(findForbiddenStrings(source)).not.toEqual([]);
  });

  it("lets only the db schema name the legacy key columns", () => {
    const column = 'varchar("v0_api_key_iv")';
    expect(
      findForbiddenStrings(column, join("server", "db", "schema.ts")),
    ).toEqual([]);
    expect(
      findForbiddenStrings(
        `${column} "v0.app"`,
        join("server", "db", "schema.ts"),
      ),
    ).toEqual(["v0.app"]);
    expect(findForbiddenStrings(column, join("lib", "x.ts"))).toEqual([
      "v0_api_key",
    ]);
  });

  it("allows the client stream parser names", () => {
    expect(
      findForbiddenStrings('import { V0Transport } from "@v0-sdk/react";'),
    ).toEqual([]);
  });
});

describe("disallowedV0Violations allowlist", () => {
  const V0_MESSAGES = join("features", "chat", "lib", "v0-messages.ts");

  it("tolerates v0/browser in v0-messages.ts", () => {
    expect(
      disallowedV0Violations(
        V0_MESSAGES,
        'import { readV0Stream } from "v0/browser";',
      ),
    ).toEqual([]);
  });

  it("still flags other v0 specifiers in v0-messages.ts", () => {
    expect(
      disallowedV0Violations(
        V0_MESSAGES,
        'import { readV0Stream } from "v0/browser";\nimport { createV0Client } from "v0";\nconst m = await import("v0/sdk");',
      ),
    ).toHaveLength(2);
  });

  it("flags v0/browser in any other file", () => {
    expect(
      disallowedV0Violations(
        join("features", "chat", "lib", "other.ts"),
        'import { readV0Stream } from "v0/browser";',
      ),
    ).toHaveLength(1);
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
