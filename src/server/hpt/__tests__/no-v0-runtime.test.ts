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
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(
        /import\s+(type\s+)?(\{[^}]*\}|[^;{]*?)\s+from\s+"v0"/g,
      )) {
        const clause = match[2] ?? "";
        const typeOnly =
          Boolean(match[1]) ||
          (clause.startsWith("{") &&
            clause
              .slice(1, -1)
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
              .every((s) => s.startsWith("type ")));
        if (!typeOnly) {
          offenders.push(`${relative(SRC, file)}: ${match[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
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
