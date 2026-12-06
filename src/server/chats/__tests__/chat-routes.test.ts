import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userId: "",
  requestBuild: vi.fn(),
  forgetChat: vi.fn(),
  getChatPreviewTarget: vi.fn(),
  buildState: { status: "idle", version: 0 } as {
    status: string;
    version: number;
    log?: string;
  },
}));

// next-auth cannot load under vitest; requireUserId is mocked below anyway.
vi.mock("@/server/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/http/request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/http/request")>()),
  requireUserId: vi.fn(async () => mocks.userId),
  assertSameOrigin: vi.fn(),
}));
vi.mock("@/server/hpt/build-queue", () => ({
  requestBuild: mocks.requestBuild,
  forgetChat: mocks.forgetChat,
  getBuildState: () => mocks.buildState,
}));
vi.mock("@/server/preview/preview-url", () => ({
  getChatPreviewTarget: mocks.getChatPreviewTarget,
}));

import {
  GET as getFiles,
  PATCH as patchFiles,
} from "@/app/api/chats/[chatId]/files/route";
import { GET as getMessages } from "@/app/api/chats/[chatId]/messages/route";
import { GET as getPreviewUrl } from "@/app/api/chats/[chatId]/preview-url/route";
import { POST as restore } from "@/app/api/chats/[chatId]/restore/route";
import {
  DELETE as deleteChatRoute,
  GET as getChat,
  PATCH as patchChat,
} from "@/app/api/chats/[chatId]/route";
import { GET as listChats } from "@/app/api/chats/route";
import { getDb } from "@/server/db/connection";
import {
  createChat,
  insertMessage,
  listFiles,
  replaceFiles,
} from "@/server/db/queries/hpt-store";
import { hpt_chats } from "@/server/db/schema";
import { acquireGeneration } from "@/server/hpt/generation-registry";
import { createTestUser, resetDb } from "@/test/db";

const ctx = (chatId: string) => ({ params: Promise.resolve({ chatId }) });
const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/x", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const get = (url = "http://localhost/api/x") => new Request(url);

let userId: string;

beforeEach(async () => {
  await resetDb();
  userId = await createTestUser();
  mocks.userId = userId;
  mocks.requestBuild.mockReset();
  mocks.forgetChat.mockReset();
  mocks.getChatPreviewTarget.mockReset();
  mocks.buildState = { status: "idle", version: 0 };
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/chats", () => {
  it("lists only the caller's chats newest first", async () => {
    const other = await createTestUser();
    const a = await createChat(userId, "a");
    await createChat(other, "theirs");
    const b = await createChat(userId, "b");
    const res = await listChats();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.chats.map((c: { id: string }) => c.id)).toEqual([b.id, a.id]);
  });
});

describe("GET/PATCH/DELETE chat", () => {
  it("returns the chat to its owner", async () => {
    const chat = await createChat(userId, "mine");
    const res = await getChat(get(), ctx(chat.id));
    expect(res.status).toBe(200);
    expect((await res.json()).title).toBe("mine");
  });

  it("GET chat of another user returns 403", async () => {
    const chat = await createChat(await createTestUser(), "theirs");
    expect((await getChat(get(), ctx(chat.id))).status).toBe(403);
  });

  it("GET unknown chat returns 404", async () => {
    const res = await getChat(
      get(),
      ctx("0b6f1c3e-8a2d-4f5e-9c7b-1d2e3f4a5b6c"),
    );
    expect(res.status).toBe(404);
  });

  it("a non-UUID chat id returns 404, not 500", async () => {
    expect((await getChat(get(), ctx("not-a-uuid"))).status).toBe(404);
  });

  it("PATCH renames the chat", async () => {
    const chat = await createChat(userId, "old");
    const res = await patchChat(json("PATCH", { title: "new" }), ctx(chat.id));
    expect(res.status).toBe(200);
    expect((await res.json()).title).toBe("new");
  });

  it("PATCH strips an unknown privacy key next to a title", async () => {
    const chat = await createChat(userId, "old");
    const res = await patchChat(
      json("PATCH", { title: "new", privacy: "public" }),
      ctx(chat.id),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.title).toBe("new");
    expect(body.privacy).toBe("private");
  });

  it("PATCH without a title (e.g. only privacy) is rejected with 400", async () => {
    const chat = await createChat(userId, "keep");
    const res = await patchChat(
      json("PATCH", { privacy: "public" }),
      ctx(chat.id),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Chat name is required");
  });

  it("PATCH of another user's chat returns 403", async () => {
    const chat = await createChat(await createTestUser(), "t");
    const res = await patchChat(json("PATCH", { title: "x" }), ctx(chat.id));
    expect(res.status).toBe(403);
  });

  it("DELETE removes the chat and its files", async () => {
    const chat = await createChat(userId, "t");
    await replaceFiles(chat.id, [{ path: "src/App.tsx", content: "x" }]);
    const res = await deleteChatRoute(json("DELETE", {}), ctx(chat.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ chatId: chat.id });
    expect((await listFiles(chat.id)).files).toEqual([]);
    expect(await getDb().select().from(hpt_chats)).toEqual([]);
    expect(mocks.forgetChat).toHaveBeenCalledWith(chat.id);
  });

  it("DELETE aborts an in-flight generation", async () => {
    const chat = await createChat(userId, "t");
    const handle = acquireGeneration(chat.id);
    await deleteChatRoute(json("DELETE", {}), ctx(chat.id));
    expect(handle.signal.aborted).toBe(true);
    handle.release();
  });

  it("DELETE of another user's chat returns 403 and keeps it", async () => {
    const chat = await createChat(await createTestUser(), "t");
    expect(
      (await deleteChatRoute(json("DELETE", {}), ctx(chat.id))).status,
    ).toBe(403);
    expect(await getDb().select().from(hpt_chats)).toHaveLength(1);
  });
});

describe("files", () => {
  it("GET returns the stored files", async () => {
    const chat = await createChat(userId);
    await replaceFiles(chat.id, [{ path: "src/App.tsx", content: "x" }]);
    const body = await (await getFiles(get(), ctx(chat.id))).json();
    expect(body.files).toEqual([
      { path: "src/App.tsx", content: "x", encoding: "utf8" },
    ]);
  });

  it("PATCH files stores files and calls requestBuild once", async () => {
    const chat = await createChat(userId);
    const res = await patchFiles(
      json("PATCH", {
        files: [
          { path: "src/App.tsx", content: "a" },
          { path: "src/b.ts", content: "b" },
        ],
      }),
      ctx(chat.id),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ messages: [] });
    expect((await listFiles(chat.id)).files.map((f) => f.path)).toEqual([
      "src/App.tsx",
      "src/b.ts",
    ]);
    expect(mocks.requestBuild).toHaveBeenCalledTimes(1);
    expect(mocks.requestBuild).toHaveBeenCalledWith(chat.id);
  });

  it("PATCH files merges into existing files and deletes null-content files", async () => {
    const chat = await createChat(userId);
    await replaceFiles(chat.id, [
      { path: "src/App.tsx", content: "old" },
      { path: "src/gone.ts", content: "g" },
      { path: "src/keep.ts", content: "k" },
    ]);
    await patchFiles(
      json("PATCH", {
        files: [
          { path: "src/App.tsx", content: "new" },
          { path: "src/gone.ts", content: null },
        ],
      }),
      ctx(chat.id),
    );
    expect((await listFiles(chat.id)).files).toEqual([
      { path: "src/App.tsx", content: "new", encoding: "utf8" },
      { path: "src/keep.ts", content: "k", encoding: "utf8" },
    ]);
  });

  it("PATCH files with duplicate paths keeps the last one", async () => {
    const chat = await createChat(userId);
    const res = await patchFiles(
      json("PATCH", {
        files: [
          { path: "src/App.tsx", content: "first" },
          { path: "src/App.tsx", content: "last" },
        ],
      }),
      ctx(chat.id),
    );
    expect(res.status).toBe(200);
    expect((await listFiles(chat.id)).files[0]?.content).toBe("last");
  });

  it('PATCH files with a ".." path returns 400 and stores nothing', async () => {
    const chat = await createChat(userId);
    await replaceFiles(chat.id, [{ path: "src/App.tsx", content: "good" }]);
    const res = await patchFiles(
      json("PATCH", {
        files: [
          { path: "src/App.tsx", content: "changed" },
          { path: "src/../../etc/passwd", content: "x" },
        ],
      }),
      ctx(chat.id),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/invalid file path/i);
    expect((await listFiles(chat.id)).files).toEqual([
      { path: "src/App.tsx", content: "good", encoding: "utf8" },
    ]);
    expect(mocks.requestBuild).not.toHaveBeenCalled();
  });

  it("PATCH files over the file limit returns 400 and stores nothing", async () => {
    const chat = await createChat(userId);
    const files = Array.from({ length: 41 }, (_, i) => ({
      path: `src/f${i}.ts`,
      content: "x",
    }));
    const res = await patchFiles(json("PATCH", { files }), ctx(chat.id));
    expect(res.status).toBe(400);
    expect((await listFiles(chat.id)).files).toEqual([]);
  });

  it("PATCH files repairs a project that already holds an unbuildable stored file", async () => {
    const chat = await createChat(userId);
    await replaceFiles(chat.id, [
      { path: "src/App.tsx", content: "old" },
      { path: "package.json", content: "{}" },
    ]);
    const paths = async () =>
      (await listFiles(chat.id)).files.map((f) => [f.path, f.content]);

    // Saving a valid file works; the pre-existing invalid one is tolerated.
    const save = await patchFiles(
      json("PATCH", { files: [{ path: "src/App.tsx", content: "new" }] }),
      ctx(chat.id),
    );
    expect(save.status).toBe(200);
    expect(await paths()).toEqual([
      ["package.json", "{}"],
      ["src/App.tsx", "new"],
    ]);

    // Writing to the invalid path is still rejected.
    const write = await patchFiles(
      json("PATCH", { files: [{ path: "package.json", content: "{ }" }] }),
      ctx(chat.id),
    );
    expect(write.status).toBe(400);
    expect((await write.json()).message).toMatch(/invalid file path/i);

    // A new invalid path is rejected and stores nothing.
    const added = await patchFiles(
      json("PATCH", {
        files: [
          { path: "src/App.tsx", content: "newer" },
          { path: "index.html", content: "x" },
        ],
      }),
      ctx(chat.id),
    );
    expect(added.status).toBe(400);
    expect(await paths()).toEqual([
      ["package.json", "{}"],
      ["src/App.tsx", "new"],
    ]);

    // Deleting the invalid file is allowed.
    const removed = await patchFiles(
      json("PATCH", { files: [{ path: "package.json", content: null }] }),
      ctx(chat.id),
    );
    expect(removed.status).toBe(200);
    expect(await paths()).toEqual([["src/App.tsx", "new"]]);
  });

  it("PATCH files rejects a new path differing only in case from a stored file", async () => {
    const chat = await createChat(userId);
    await replaceFiles(chat.id, [{ path: "src/App.tsx", content: "a" }]);
    const res = await patchFiles(
      json("PATCH", { files: [{ path: "src/app.tsx", content: "b" }] }),
      ctx(chat.id),
    );
    expect(res.status).toBe(400);
    expect((await listFiles(chat.id)).files.map((f) => f.path)).toEqual([
      "src/App.tsx",
    ]);
  });

  it("PATCH files can save either file of a stored case clash (whatever the DB sort order)", async () => {
    const chat = await createChat(userId);
    await replaceFiles(chat.id, [
      { path: "src/app.tsx", content: "lower" },
      { path: "src/App.tsx", content: "upper" },
    ]);
    for (const path of ["src/App.tsx", "src/app.tsx"]) {
      const res = await patchFiles(
        json("PATCH", { files: [{ path, content: `saved ${path}` }] }),
        ctx(chat.id),
      );
      expect(res.status, path).toBe(200);
    }
    const files = Object.fromEntries(
      (await listFiles(chat.id)).files.map((f) => [f.path, f.content]),
    );
    expect(files).toEqual({
      "src/App.tsx": "saved src/App.tsx",
      "src/app.tsx": "saved src/app.tsx",
    });
  });

  it("PATCH files on another user's chat returns 403", async () => {
    const chat = await createChat(await createTestUser());
    const res = await patchFiles(
      json("PATCH", { files: [{ path: "src/a.ts", content: "x" }] }),
      ctx(chat.id),
    );
    expect(res.status).toBe(403);
  });
});

describe("GET messages", () => {
  it("pages newest first with a cursor", async () => {
    const chat = await createChat(userId);
    for (const n of [1, 2, 3]) {
      await insertMessage({
        chatId: chat.id,
        role: "user",
        content: `m${n}`,
        parts: [],
        status: "done",
      });
    }
    const first = await (
      await getMessages(get("http://localhost/api/x?limit=2"), ctx(chat.id))
    ).json();
    expect(first.messages.map((m: { content: string }) => m.content)).toEqual([
      "m3",
      "m2",
    ]);
    expect(first.cursor).toBeTruthy();
    const second = await (
      await getMessages(
        get(`http://localhost/api/x?limit=2&cursor=${first.cursor}`),
        ctx(chat.id),
      )
    ).json();
    expect(second.messages.map((m: { content: string }) => m.content)).toEqual([
      "m1",
    ]);
    expect(second.cursor).toBeNull();
  });

  it.each(["0", "101", "abc", "1.5"])("limit=%s returns 400", async (limit) => {
    const chat = await createChat(userId);
    const res = await getMessages(
      get(`http://localhost/api/x?limit=${limit}`),
      ctx(chat.id),
    );
    expect(res.status).toBe(400);
  });

  it("accepts limit 1 and 100", async () => {
    const chat = await createChat(userId);
    for (const limit of ["1", "100"]) {
      const res = await getMessages(
        get(`http://localhost/api/x?limit=${limit}`),
        ctx(chat.id),
      );
      expect(res.status).toBe(200);
    }
  });

  it.each([
    "!!!",
    Buffer.from("123|not-a-uuid").toString("base64url"),
    Buffer.from("abc|0b6f1c3e-8a2d-4f5e-9c7b-1d2e3f4a5b6c").toString(
      "base64url",
    ),
  ])("invalid cursor %s returns 400", async (cursor) => {
    const chat = await createChat(userId);
    const res = await getMessages(
      get(`http://localhost/api/x?cursor=${cursor}`),
      ctx(chat.id),
    );
    expect(res.status).toBe(400);
  });

  it("returns 403 for another user's chat", async () => {
    const chat = await createChat(await createTestUser());
    expect((await getMessages(get(), ctx(chat.id))).status).toBe(403);
  });
});

describe("create-chat rate limit", () => {
  it("create-chat rate limit (50 per 24 h) returns 429", async () => {
    await getDb()
      .insert(hpt_chats)
      .values(Array.from({ length: 50 }, () => ({ user_id: userId })));
    const { assertWithinChatRateLimit } = await import(
      "@/server/chats/rate-limit"
    );
    await expect(assertWithinChatRateLimit(userId)).rejects.toMatchObject({
      status: 429,
    });
    const other = await createTestUser();
    await expect(assertWithinChatRateLimit(other)).resolves.toBeUndefined();
  });
});

describe("preview-url", () => {
  it("works for an hpt chat of the caller", async () => {
    const chat = await createChat(userId);
    mocks.getChatPreviewTarget.mockResolvedValue({
      url: "http://p/x",
      origin: "http://p",
    });
    const res = await getPreviewUrl(get(), ctx(chat.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      preview: { url: "http://p/x", origin: "http://p" },
      building: false,
      status: "idle",
      version: 0,
    });
  });

  it("reports a failed rebuild with its log, so the panel can say so", async () => {
    const chat = await createChat(userId);
    mocks.getChatPreviewTarget.mockResolvedValue(null);
    mocks.buildState = {
      status: "failed",
      version: 2,
      log: "src/App.tsx: Unexpected token",
    };
    const body = await (await getPreviewUrl(get(), ctx(chat.id))).json();
    expect(body).toEqual({
      preview: null,
      building: false,
      status: "failed",
      version: 2,
      log: "src/App.tsx: Unexpected token",
    });
  });

  it("returns 403 for another user's chat", async () => {
    const chat = await createChat(await createTestUser());
    expect((await getPreviewUrl(get(), ctx(chat.id))).status).toBe(403);
  });
});

describe("501 stubs", () => {
  it("POST restore", async () => {
    const chat = await createChat(userId);
    const res = await restore(json("POST", { messageId: "m" }), ctx(chat.id));
    expect(res.status).toBe(501);
    expect((await res.json()).message).toBe("Not available in HPT yet");
  });

  it("still answers 403 for another user's chat before the 501", async () => {
    const chat = await createChat(await createTestUser());
    expect((await restore(json("POST", {}), ctx(chat.id))).status).toBe(403);
  });
});
