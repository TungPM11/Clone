import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userId: "", requestBuild: vi.fn() }));

// next-auth cannot load under vitest; requireUserId is mocked below anyway.
vi.mock("@/server/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/http/request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/http/request")>()),
  requireUserId: vi.fn(async () => mocks.userId),
  assertSameOrigin: vi.fn(),
}));
vi.mock("@/server/hpt/build-queue", () => ({
  requestBuild: mocks.requestBuild,
}));

import { GET, POST } from "@/app/api/chats/[chatId]/visual-edit/route";
import {
  createChat,
  listFiles,
  replaceFiles,
} from "@/server/db/queries/hpt-store";
import { acquireGeneration } from "@/server/hpt/generation-registry";
import { sourceHash } from "@/server/hpt/source-hash";
import { createTestUser, resetDb } from "@/test/db";

const APP = 'const A = () => <main><h1 className="a">Hi</h1></main>;';
const OTHER = 'const B = () => <main><p className="b">Yo</p></main>;';
const H1 = `src/App.tsx:1:${APP.indexOf("<h1")}`;
const P = `src/B.tsx:1:${OTHER.indexOf("<p")}`;
const FILES = [
  { path: "src/App.tsx", content: APP },
  { path: "src/B.tsx", content: OTHER },
];
const HASHES = {
  "src/App.tsx": sourceHash(APP),
  "src/B.tsx": sourceHash(OTHER),
};
const style = (loc: string, value = "17px") => ({
  kind: "style",
  loc,
  property: "fontSize",
  value,
});

let chatId: string;

const context = () => ({ params: Promise.resolve({ chatId }) });
const url = () => `http://app.test/api/chats/${chatId}/visual-edit`;
const post = (changes: unknown[], hashes: object = HASHES, build = false) =>
  POST(
    new Request(url(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ changes, hashes, build }),
    }),
    context(),
  );
const stored = async () =>
  (await listFiles(chatId)).files.map((file) => file.content);

beforeEach(async () => {
  await resetDb();
  mocks.requestBuild.mockClear();
  mocks.userId = await createTestUser();
  chatId = (await createChat(mocks.userId, "t")).id;
  await replaceFiles(chatId, FILES);
});

describe("visual edit route", () => {
  it("writes at once and builds only when asked", async () => {
    expect((await post([style(H1)])).status).toBe(200);
    expect((await stored())[0]).toContain('className="a text-[17px]"');
    expect(mocks.requestBuild).not.toHaveBeenCalled();
    expect((await post([style(H1)], HASHES, true)).status).toBe(200);
    expect(mocks.requestBuild).toHaveBeenCalledWith(chatId);
  });

  it("applies each list to the code as it was built", async () => {
    await post([style(H1)]);
    expect((await post([style(H1, "20px"), style(P)])).status).toBe(200);
    expect((await stored())[0]).toContain('className="a text-[20px]"');
    expect((await stored())[1]).toContain('className="b text-[17px]"');
    // Undo of everything puts the files back, added ones included.
    await post([{ kind: "theme", name: "--spacing", value: "1rem" }]);
    expect((await post([])).status).toBe(200);
    expect(await stored()).toEqual([APP, OTHER]);
  });

  it("refuses to overwrite a change made elsewhere meanwhile", async () => {
    await post([style(H1)]);
    const edited = [{ ...FILES[0], content: "// typed" }, FILES[1]];
    await replaceFiles(chatId, edited as typeof FILES);
    const res = await post([style(H1, "20px")]);
    expect(res.status).toBe(409);
    expect((await stored())[0]).toBe("// typed");
  });

  it("describes an element", async () => {
    const res = await GET(new Request(`${url()}?loc=${H1}`), context());
    expect(await res.json()).toEqual({
      found: true,
      text: true,
      deletable: true,
      locked: [],
      siblings: expect.any(Array),
    });
  });

  it("writes nothing when one file changed since the build", async () => {
    const res = await post([style(H1), style(P)], {
      ...HASHES,
      "src/B.tsx": "old",
    });
    expect(res.status).toBe(409);
    expect((await res.json()).staleFiles).toEqual(["src/B.tsx"]);
    expect(await stored()).toEqual([APP, OTHER]);
  });

  it("writes nothing when one change cannot be applied", async () => {
    const res = await post([
      style(H1),
      { kind: "delete", loc: "src/B.tsx:9:0" },
    ]);
    expect(res.status).toBe(400);
    expect(await stored()).toEqual([APP, OTHER]);
  });

  it("refuses values that would inject classes", async () => {
    expect((await post([style(H1, "17px] x")])).status).toBe(400);
    expect(await stored()).toEqual([APP, OTHER]);
  });

  it("writes theme overrides", async () => {
    const res = await post([
      { kind: "theme", name: "--spacing", value: "0.3rem" },
    ]);
    expect(res.status).toBe(200);
    const theme = (await listFiles(chatId)).files.find(
      (file) => file.path === "src/theme.css",
    );
    expect(theme?.content).toContain("--spacing: 0.3rem;");
  });

  it("is refused for another user and while a reply runs", async () => {
    const slot = acquireGeneration(chatId);
    const busy = await post([style(H1)]);
    slot.release();
    expect(busy.status).toBe(409);
    expect((await busy.json()).staleFiles).toBeUndefined();

    mocks.userId = await createTestUser();
    expect([403, 404]).toContain((await post([style(H1)])).status);
    expect(await stored()).toEqual([APP, OTHER]);
  });
});
