// End-to-end smoke test: real route handlers, real test database, real
// Docker sandbox build, fake model server. Needs `pnpm sandbox:image` first.
// Run with `pnpm test:e2e` (sets HPT_E2E=1).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readV0Stream } from "v0";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({ userId: "" }));

// next-auth cannot load under vitest; only the session lookup is mocked.
vi.mock("@/server/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/http/request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/http/request")>()),
  requireUserId: vi.fn(async () => mocks.userId),
  assertSameOrigin: vi.fn(),
}));

import { POST as sendRoute } from "@/app/api/chats/[chatId]/messages/route";
import { POST as createRoute } from "@/app/api/chats/route";
import { listFiles } from "@/server/db/queries/hpt-store";
import {
  ensureBuilt,
  getBuildState,
  getServedBuildDir,
} from "@/server/hpt/build-queue";
import { generationHub } from "@/server/hpt/generation-hub";
import { proxyPreviewRequest } from "@/server/preview/proxy-preview";
import { createPreviewToken } from "@/server/preview/token";
import { createTestUser, resetDb } from "@/test/db";
import {
  type FakeModelServer,
  startFakeModelServer,
} from "@/test/fake-model-server";

const FENCE = "```";
const appFile = (heading: string) =>
  `${FENCE}tsx\n// file: src/App.tsx\nexport default function App() {\n  return <h1 className="text-3xl">${heading}</h1>;\n}\n${FENCE}\n`;

const PREVIEW_HOST = "preview.test";
const post = (body: unknown) =>
  new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

let dataDir: string;
const servers: FakeModelServer[] = [];
const chatIds: string[] = [];

async function startModel(reply: string[]): Promise<void> {
  const server = await startFakeModelServer(reply);
  servers.push(server);
  vi.stubEnv("MODEL_BASE_URL", server.baseUrl);
}

async function waitForVersion(chatId: string, version: number) {
  const until = Date.now() + 120_000;
  for (;;) {
    const state = getBuildState(chatId);
    if (state.status === "ready" && state.version >= version) {
      return state;
    }
    if (state.status === "failed") {
      throw new Error(`build failed:\n${state.log}`);
    }
    if (Date.now() > until) {
      throw new Error(`timed out waiting for build v${version}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function servedText(chatId: string, segments: string[]) {
  const token = createPreviewToken({
    chatId,
    userId: mocks.userId,
    appOrigin: "http://app.test",
  });
  const rest = segments.length > 0 ? `/${segments.join("/")}` : "";
  const res = await proxyPreviewRequest(
    new Request(`http://${PREVIEW_HOST}/preview/${token}${rest}`, {
      headers: { host: PREVIEW_HOST },
    }),
    token,
    segments,
  );
  expect(res.status).toBe(200);
  return res.text();
}

describe.skipIf(!process.env.HPT_E2E)("smoke: create, build, edit", () => {
  beforeAll(() => {
    // Before the build queue singleton exists: it reads HPT_DATA_DIR once.
    dataDir = mkdtempSync(path.join(tmpdir(), "hpt-smoke-"));
    process.env.HPT_DATA_DIR = dataDir;
  });

  afterAll(() => {
    delete process.env.HPT_DATA_DIR;
    rmSync(dataDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await resetDb();
    mocks.userId = await createTestUser();
    vi.stubEnv("MODEL_NAME", "qwen2.5-coder:7b");
    vi.stubEnv("MODEL_API_KEY", "");
    vi.stubEnv("PREVIEW_ORIGIN", `http://${PREVIEW_HOST}`);
  });

  afterEach(async () => {
    for (const id of chatIds.splice(0)) {
      generationHub.forget(id);
    }
    vi.unstubAllEnvs();
    await Promise.all(servers.splice(0).map((s) => s.close()));
  });

  it("streams a reply, builds it in the sandbox, serves it, and rebuilds after an edit", async () => {
    await startModel(["Here is your page.\n", appFile("Hello HPT smoke")]);
    const created = await createRoute(post({ message: "Build a hello page" }));
    expect(created.status).toBe(200);
    const first = await readV0Stream(created).final;
    const chatId = first.chat?.id as string;
    expect(chatId).toBeTruthy();
    chatIds.push(chatId);
    expect((await listFiles(chatId)).files.map((f) => f.path)).toEqual([
      "src/App.tsx",
    ]);

    await ensureBuilt(chatId);
    const v1 = await waitForVersion(chatId, 1);
    expect(v1.version).toBe(1);
    expect(getServedBuildDir(chatId)).toBeTruthy();

    const html = await servedText(chatId, []);
    const script = /src="\.\/(assets\/[^"]+\.js)"/.exec(html)?.[1];
    expect(script).toBeDefined();
    const js = await servedText(chatId, (script ?? "").split("/"));
    expect(js).toContain("Hello HPT smoke");

    await startModel(["Changed the heading.\n", appFile("Edited heading")]);
    const sent = await sendRoute(post({ message: "Change the heading" }), {
      params: Promise.resolve({ chatId }),
    });
    expect(sent.status).toBe(200);
    await readV0Stream(sent).final;

    const v2 = await waitForVersion(chatId, 2);
    expect(v2.version).toBeGreaterThan(v1.version);
    const html2 = await servedText(chatId, []);
    const script2 = /src="\.\/(assets\/[^"]+\.js)"/.exec(html2)?.[1];
    const js2 = await servedText(chatId, (script2 ?? "").split("/"));
    expect(js2).toContain("Edited heading");
  }, 240_000);
});
