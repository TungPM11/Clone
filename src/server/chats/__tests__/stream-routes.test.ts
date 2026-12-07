import { and, eq } from "drizzle-orm";
import type { Message } from "v0";
import { readV0Stream, V0StreamError } from "v0";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userId: "",
  requestBuild: vi.fn(),
  /** Makes the named store function reject with this error. */
  fault: undefined as
    | { fn: "getChat" | "insertMessage"; error: Error }
    | undefined,
}));

// next-auth cannot load under vitest; requireUserId is mocked below anyway.
vi.mock("@/server/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/http/request", async (importOriginal) => {
  const { unauthorizedError } = await import("@/server/http/errors");
  return {
    ...(await importOriginal<typeof import("@/server/http/request")>()),
    requireUserId: vi.fn(async () => {
      if (!mocks.userId) {
        throw unauthorizedError();
      }
      return mocks.userId;
    }),
    assertSameOrigin: vi.fn(),
  };
});
vi.mock("@/server/hpt/build-queue", () => ({
  requestBuild: mocks.requestBuild,
  forgetChat: vi.fn(async () => undefined),
}));
vi.mock("@/server/db/queries/hpt-store", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/db/queries/hpt-store")>();
  return {
    ...actual,
    getChat: (...args: Parameters<typeof actual.getChat>) =>
      mocks.fault?.fn === "getChat"
        ? Promise.reject(mocks.fault.error)
        : actual.getChat(...args),
    insertMessage: (...args: Parameters<typeof actual.insertMessage>) =>
      mocks.fault?.fn === "insertMessage"
        ? Promise.reject(mocks.fault.error)
        : actual.insertMessage(...args),
  };
});

import { PATCH as patchFiles } from "@/app/api/chats/[chatId]/files/route";
import { POST as stopRoute } from "@/app/api/chats/[chatId]/messages/[messageId]/stop/route";
import {
  GET as listRoute,
  POST as sendRoute,
} from "@/app/api/chats/[chatId]/messages/route";
import { POST as resumeRoute } from "@/app/api/chats/[chatId]/resume/route";
import { DELETE as deleteRoute } from "@/app/api/chats/[chatId]/route";
import { POST as createRoute } from "@/app/api/chats/route";
import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { getDb } from "@/server/db/connection";
import {
  createChat,
  insertMessage,
  listFiles,
  replaceFiles,
} from "@/server/db/queries/hpt-store";
import { hpt_chats, hpt_messages } from "@/server/db/schema";
import { MODEL_TRUNCATED_CODE } from "@/server/hpt/generate";
import { generationHub } from "@/server/hpt/generation-hub";
import {
  abortChatGeneration,
  acquireGeneration,
} from "@/server/hpt/generation-registry";
import { resetStaleMessageSweepForTests } from "@/server/hpt/stale-messages";
import { createTestUser, resetDb } from "@/test/db";
import {
  type FakeModelScript,
  type FakeModelServer,
  type FakeModelServerOptions,
  startFakeModelServer,
} from "@/test/fake-model-server";

type Parts = Message["parts"];

const FENCE = "```";
const block = (path: string, content: string) =>
  `${FENCE}tsx\n// file: ${path}\n${content}\n${FENCE}\n`;

const ctx = (chatId: string) => ({ params: Promise.resolve({ chatId }) });
const stopCtx = (chatId: string, messageId: string) => ({
  params: Promise.resolve({ chatId, messageId }),
});
const post = (body: unknown, signal?: AbortSignal) =>
  new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
const patch = (body: unknown) =>
  new Request("http://localhost/api/x", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

let userId: string;
const servers: FakeModelServer[] = [];

async function startModel(
  script: FakeModelScript,
  options?: FakeModelServerOptions,
): Promise<FakeModelServer> {
  const server = await startFakeModelServer(script, options);
  servers.push(server);
  vi.stubEnv("MODEL_BASE_URL", server.baseUrl);
  return server;
}

async function waitFor(check: () => boolean | Promise<boolean>) {
  const until = Date.now() + 3000;
  while (!(await check())) {
    if (Date.now() > until) {
      throw new Error("timed out waiting for condition");
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function assistantRows(chatId: string) {
  return getDb()
    .select()
    .from(hpt_messages)
    .where(
      and(eq(hpt_messages.chat_id, chatId), eq(hpt_messages.role, "assistant")),
    );
}

async function chatRows() {
  return getDb().select().from(hpt_chats);
}

/** True once the chat has no running generation. */
function isIdle(chatId: string): boolean {
  try {
    acquireGeneration(chatId).release();
    return true;
  } catch {
    return false;
  }
}

beforeEach(async () => {
  await resetDb();
  userId = await createTestUser();
  mocks.userId = userId;
  mocks.fault = undefined;
  mocks.requestBuild.mockReset();
  vi.stubEnv("MODEL_NAME", "qwen2.5-coder:7b");
  vi.stubEnv("MODEL_API_KEY", "");
});

afterEach(async () => {
  // The hub and the registry are process singletons: stop and drop every run
  // of this test so none leaks into the next one.
  for (const chat of await chatRows()) {
    abortChatGeneration(chat.id);
    generationHub.forget(chat.id);
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("POST /api/chats (create)", () => {
  it("create returns a stream whose final message contains the file-edit parts and creates hpt_files rows", async () => {
    await startModel(
      ["Here is your app.\n", block("src/App.tsx", "export default 1;")],
      { splitLines: true },
    );

    const res = await createRoute(post({ message: "Build a counter app" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const final = await readV0Stream(res).final;

    const chatId = final.chat?.id as string;
    expect(chatId).toBeTruthy();
    expect(final.title).toBe("Build a counter app");
    const parts = final.parts as Parts;
    expect(parts[0]).toMatchObject({ type: "text", text: "Here is your app." });
    expect(parts).toContainEqual(
      expect.objectContaining({
        type: "file-edit",
        operation: "create",
        path: "src/App.tsx",
      }),
    );
    expect((await listFiles(chatId)).files).toEqual([
      { path: "src/App.tsx", content: "export default 1;\n", encoding: "utf8" },
    ]);
    const [assistant] = await assistantRows(chatId);
    expect(assistant?.status).toBe("done");
    expect(mocks.requestBuild).toHaveBeenCalledWith(chatId);
    const [chat] = await chatRows();
    expect(chat?.user_id).toBe(userId);
  });

  it("create with the model server down returns 503 and leaves no chat row", async () => {
    const server = await startModel([]);
    await server.close();

    const res = await createRoute(post({ message: "hi" }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe(API_ERROR_CODES.modelUnavailable);
    expect(body.message).toMatch(/model server .* is unavailable/);
    expect(await chatRows()).toEqual([]);
  });

  it('create with a missing model returns 503 with the "pull the model" message', async () => {
    await startModel([], { models: ["llama3:8b"] });

    const res = await createRoute(post({ message: "hi" }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe(API_ERROR_CODES.modelUnavailable);
    expect(body.message).toContain('ollama pull qwen2.5-coder:7b"');
    expect(await chatRows()).toEqual([]);
  });

  it("unauthenticated create returns 401 and creates nothing", async () => {
    await startModel(["x"]);
    mocks.userId = "";
    const res = await createRoute(post({ message: "hi" }));
    expect(res.status).toBe(401);
    expect(await chatRows()).toEqual([]);
  });

  it("an invalid body returns 400", async () => {
    await startModel(["x"]);
    const res = await createRoute(post({ message: "  " }));
    expect(res.status).toBe(400);
    expect(await chatRows()).toEqual([]);
  });

  it("a message longer than the context budget allows returns 400 stating the maximum, before creating a chat", async () => {
    await startModel(["x"]);
    vi.stubEnv("MODEL_CONTEXT_CHARS", "4000");
    const res = await createRoute(post({ message: "m".repeat(3001) }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.message).toContain("3000");
    expect(body.message).toMatch(/too long/i);
    expect(await chatRows()).toEqual([]);

    const chat = await createChat(userId);
    const send = await sendRoute(
      post({ message: "m".repeat(3001) }),
      ctx(chat.id),
    );
    expect(send.status).toBe(400);
    const ok = await sendRoute(
      post({ message: "m".repeat(3000) }),
      ctx(chat.id),
    );
    expect(ok.status).toBe(200);
    await ok.text();
  });

  it("a generation that fails to start returns a 500 without the raw error and deletes the new chat", async () => {
    await startModel(["x"]);
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    mocks.fault = {
      fn: "getChat",
      error: new Error('relation "secret_table_xyz" does not exist'),
    };

    const res = await createRoute(post({ message: "hi" }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret_table_xyz");
    mocks.fault = undefined;
    expect(await chatRows()).toEqual([]);
    expect(errors).toHaveBeenCalled();
  });

  it("a database error saving the messages is not leaked to the client and the empty chat is deleted", async () => {
    const server = await startModel(["x"]);
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    mocks.fault = {
      fn: "insertMessage",
      error: new Error('duplicate key value violates "secret_constraint_xyz"'),
    };

    // The messages are saved before the first (`chat`) event, so the failure
    // surfaces as a real HTTP error instead of a stream error event.
    const res = await createRoute(post({ message: "hi" }));
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toContain("secret_constraint_xyz");
    expect(JSON.parse(body).message).toBe("Failed to start the chat");
    mocks.fault = undefined;
    expect(await chatRows()).toEqual([]);
    expect(server.requests).toHaveLength(0);
    expect(errors).toHaveBeenCalled();
  });

  it("aborting the create response right after the chat event does not stop the generation", async () => {
    await startModel(
      ["Here.\n", block("src/App.tsx", "export default 2;"), "Done."],
      { chunkDelayMs: 20 },
    );
    const controller = new AbortController();

    const res = await createRoute(
      post({ message: "Build" }, controller.signal),
    );
    expect(res.status).toBe(200);
    // Like the SDK's onChatCreated stop(): read the chat event, then abort.
    const reader = res.body?.getReader();
    const first = await reader?.read();
    expect(new TextDecoder().decode(first?.value)).toContain('"object":"chat"');
    controller.abort();
    await reader?.cancel();

    const [chat] = await chatRows();
    const chatId = chat?.id as string;
    await waitFor(async () => {
      const [row] = await assistantRows(chatId);
      return row?.status === "done" && isIdle(chatId);
    });
    expect((await listFiles(chatId)).files.map((f) => f.path)).toEqual([
      "src/App.tsx",
    ]);
    expect(mocks.requestBuild).toHaveBeenCalledWith(chatId);
  });
});

describe("POST /api/chats/:chatId/messages (send)", () => {
  it("send continues the same chat and includes existing files in the prompt", async () => {
    const server = await startModel([
      "Updated.\n",
      block("src/App.tsx", "export const MARKER = 43;"),
    ]);
    const chat = await createChat(userId, "Existing");
    await replaceFiles(chat.id, [
      { path: "src/App.tsx", content: "export const MARKER = 42;" },
    ]);

    const res = await sendRoute(post({ message: "Bump it" }), ctx(chat.id));
    expect(res.status).toBe(200);
    const final = await readV0Stream(res).final;

    expect(final.chat?.id).toBe(chat.id);
    expect(final.parts as Parts).toContainEqual(
      expect.objectContaining({
        type: "file-edit",
        operation: "update",
        path: "src/App.tsx",
      }),
    );
    expect(server.requests).toHaveLength(1);
    const prompt = JSON.stringify(server.requests[0]);
    expect(prompt).toContain("export const MARKER = 42;");
    expect(prompt).toContain("Bump it");
    expect(await chatRows()).toHaveLength(1);
    expect((await chatRows())[0]?.title).toBe("Existing");
    expect((await listFiles(chat.id)).files[0]?.content).toBe(
      "export const MARKER = 43;\n",
    );
    expect(mocks.requestBuild).toHaveBeenCalledWith(chat.id);
  });

  it("two sends at once: second gets 409", async () => {
    await startModel(["Working"], { hang: true });
    const chat = await createChat(userId);

    const first = await sendRoute(post({ message: "one" }), ctx(chat.id));
    expect(first.status).toBe(200);
    const second = await sendRoute(post({ message: "two" }), ctx(chat.id));
    expect(second.status).toBe(409);
    expect((await second.json()).message).toBe(
      "A reply is already being generated for this chat",
    );

    await first.body?.cancel();
    // Cancelling only detaches the response; the generation keeps running.
    expect(isIdle(chat.id)).toBe(false);
    abortChatGeneration(chat.id);
    await waitFor(() => isIdle(chat.id));
  });

  it("a response that is never read does not block the generation", async () => {
    await startModel(["Hello ", "there\n", block("src/A.tsx", "export {}")]);
    const chat = await createChat(userId);

    const res = await sendRoute(post({ message: "hi" }), ctx(chat.id));
    expect(res.status).toBe(200);

    await waitFor(async () => {
      const [row] = await assistantRows(chat.id);
      return row?.status === "done" && isIdle(chat.id);
    });
    expect((await listFiles(chat.id)).files).toHaveLength(1);
    await res.body?.cancel();
  });

  it("send with the model unavailable returns 503 before saving anything", async () => {
    await startModel([], { modelsStatus: 500 });
    const chat = await createChat(userId);
    const res = await sendRoute(post({ message: "hi" }), ctx(chat.id));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe(API_ERROR_CODES.modelUnavailable);
    expect(
      await getDb()
        .select()
        .from(hpt_messages)
        .where(eq(hpt_messages.chat_id, chat.id)),
    ).toEqual([]);
  });

  it("another user cannot send to my chat (403)", async () => {
    const server = await startModel(["x"]);
    const chat = await createChat(await createTestUser());
    const res = await sendRoute(post({ message: "hi" }), ctx(chat.id));
    expect(res.status).toBe(403);
    expect(server.requests).toHaveLength(0);
  });

  it("unauthenticated send returns 401", async () => {
    await startModel(["x"]);
    const chat = await createChat(userId);
    mocks.userId = "";
    const res = await sendRoute(post({ message: "hi" }), ctx(chat.id));
    expect(res.status).toBe(401);
  });

  it("a model failure mid-stream ends with a model_unavailable error frame and status error", async () => {
    await startModel({ status: 500, body: "boom" });
    const chat = await createChat(userId);

    const res = await sendRoute(post({ message: "hi" }), ctx(chat.id));
    expect(res.status).toBe(200);
    const error = await readV0Stream(res).final.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(V0StreamError);
    expect((error as V0StreamError).code).toBe(
      API_ERROR_CODES.modelUnavailable,
    );
    const [row] = await assistantRows(chat.id);
    expect(row?.status).toBe("error");
    await waitFor(() => isIdle(chat.id));
  });

  it("a truncated reply ends with a model_truncated error frame and keeps earlier files", async () => {
    await startModel([
      block("src/A.tsx", "export const a = 1;"),
      `${FENCE}tsx\n// file: src/B.tsx\nexport const b`,
    ]);
    const chat = await createChat(userId);

    const res = await sendRoute(post({ message: "hi" }), ctx(chat.id));
    const error = await readV0Stream(res).final.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(V0StreamError);
    expect((error as V0StreamError).code).toBe(MODEL_TRUNCATED_CODE);
    expect((await listFiles(chat.id)).files.map((f) => f.path)).toEqual([
      "src/A.tsx",
    ]);
    const [row] = await assistantRows(chat.id);
    expect(row?.status).toBe("error");
  });
});

describe("POST stop", () => {
  async function startHangingSend(chatId: string) {
    const server = await startModel(["Starting"], { hang: true });
    const res = await sendRoute(post({ message: "go" }), ctx(chatId));
    expect(res.status).toBe(200);
    const result = readV0Stream(res);
    const final = result.final;
    let messageId: string | undefined;
    for await (const update of result.stream) {
      if (update.event.object === "message.parts.chunk") {
        messageId = update.event.id;
        break;
      }
    }
    await waitFor(() => server.requests.length === 1);
    return { server, final, messageId: messageId as string };
  }

  it("stop aborts the generation and the message becomes stopped", async () => {
    const chat = await createChat(userId);
    const { server, final, messageId } = await startHangingSend(chat.id);
    const resumed = await resumeRoute(post({}), ctx(chat.id));
    expect(resumed.status).toBe(200);
    const resumedFinal = readV0Stream(resumed).final;

    const res = await stopRoute(post({}), stopCtx(chat.id, messageId));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const snapshot = await final;
    expect(snapshot.status).toBe("done");
    expect((await resumedFinal).status).toBe("done");
    const [row] = await assistantRows(chat.id);
    expect(row?.id).toBe(messageId);
    expect(row?.status).toBe("stopped");
    await waitFor(() => isIdle(chat.id));
    await waitFor(() => server.openConnections() === 0);
  });

  it("stop is idempotent: 200 when nothing is running", async () => {
    const chat = await createChat(userId);
    const res = await stopRoute(
      post({}),
      stopCtx(chat.id, "0b6f1c3e-8a2d-4f5e-9c7b-1d2e3f4a5b6c"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("an invalid message id returns 400", async () => {
    const chat = await createChat(userId);
    const res = await stopRoute(post({}), stopCtx(chat.id, "bad id!"));
    expect(res.status).toBe(400);
  });

  it("another user cannot stop my generation (403)", async () => {
    const chat = await createChat(userId);
    const { final, messageId } = await startHangingSend(chat.id);

    mocks.userId = await createTestUser();
    const res = await stopRoute(post({}), stopCtx(chat.id, messageId));
    expect(res.status).toBe(403);
    expect(isIdle(chat.id)).toBe(false);

    mocks.userId = userId;
    await stopRoute(post({}), stopCtx(chat.id, messageId));
    await final;
    await waitFor(() => isIdle(chat.id));
  });
});

describe("POST resume", () => {
  it("returns 204 when nothing is generating", async () => {
    const chat = await createChat(userId);
    const res = await resumeRoute(post({}), ctx(chat.id));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
  });

  it("marks a reply orphaned by a restart (streaming, no run) as stopped", async () => {
    resetStaleMessageSweepForTests();
    const chat = await createChat(userId);
    await insertMessage({
      chatId: chat.id,
      role: "assistant",
      content: "half a reply",
      parts: [{ type: "text", text: "half a reply" }],
      status: "streaming",
    });
    const res = await resumeRoute(post({}), ctx(chat.id));
    expect(res.status).toBe(204);
    const [row] = await assistantRows(chat.id);
    expect(row?.status).toBe("stopped");
  });

  it("listing the messages also marks an orphaned reply as stopped", async () => {
    resetStaleMessageSweepForTests();
    const chat = await createChat(userId);
    await insertMessage({
      chatId: chat.id,
      role: "assistant",
      content: "half a reply",
      parts: [{ type: "text", text: "half a reply" }],
      status: "streaming",
    });
    const res = await listRoute(
      new Request("http://localhost/api/x?limit=10"),
      ctx(chat.id),
    );
    expect(res.status).toBe(200);
    const { messages } = (await res.json()) as {
      messages: { finishReason: unknown }[];
    };
    expect(messages[0]?.finishReason).toBe("other");
  });

  async function startSlowSend(chatId: string) {
    const server = await startModel(
      [
        "First ",
        "part.\n",
        block("src/App.tsx", "export default 3;"),
        "Then ",
        "more ",
        "text.",
      ],
      { chunkDelayMs: 30 },
    );
    const res = await sendRoute(post({ message: "go" }), ctx(chatId));
    expect(res.status).toBe(200);
    return { server, res };
  }

  it("mid-generation it replays from the start and ends with the persisted parts", async () => {
    const chat = await createChat(userId);
    const { server, res } = await startSlowSend(chat.id);
    await res.body?.cancel(); // the original client went away
    await waitFor(() => server.requests.length === 1);

    const resumed = await resumeRoute(post({}), ctx(chat.id));
    expect(resumed.status).toBe(200);
    expect(resumed.headers.get("content-type")).toContain("text/event-stream");
    const final = await readV0Stream(resumed).final;

    expect(final.chat?.id).toBe(chat.id);
    const [row] = await assistantRows(chat.id);
    expect(row?.status).toBe("done");
    expect(final.parts).toEqual(row?.parts);
    expect(final.parts as Parts).toContainEqual(
      expect.objectContaining({ type: "file-edit", path: "src/App.tsx" }),
    );
  });

  it("two concurrent subscribers both get the full stream", async () => {
    const chat = await createChat(userId);
    const { res } = await startSlowSend(chat.id);
    const resumed = await resumeRoute(post({}), ctx(chat.id));
    expect(resumed.status).toBe(200);

    const [a, b] = await Promise.all([
      readV0Stream(res).final,
      readV0Stream(resumed).final,
    ]);
    expect(a.parts).toEqual(b.parts);
    expect(a.chat?.id).toBe(chat.id);
    expect(b.chat?.id).toBe(chat.id);
    const [row] = await assistantRows(chat.id);
    expect(b.parts).toEqual(row?.parts);
  });

  it("returns 204 after the reply finished, even while its run is retained", async () => {
    await startModel(["Done."]);
    const chat = await createChat(userId);
    const res = await sendRoute(post({ message: "hi" }), ctx(chat.id));
    await readV0Stream(res).final;
    expect(generationHub.has(chat.id)).toBe(true);

    const resumed = await resumeRoute(post({}), ctx(chat.id));
    expect(resumed.status).toBe(204);
  });

  it("returns 403 for another user's chat", async () => {
    const chat = await createChat(await createTestUser());
    expect((await resumeRoute(post({}), ctx(chat.id))).status).toBe(403);
  });
});

describe("DELETE chat during a run", () => {
  it("aborts the generation and clears the hub entry", async () => {
    const server = await startModel(["Working"], { hang: true });
    const chat = await createChat(userId);
    const res = await sendRoute(post({ message: "go" }), ctx(chat.id));
    const final = readV0Stream(res).final.catch((e: unknown) => e);
    await waitFor(() => server.requests.length === 1);
    expect(generationHub.has(chat.id)).toBe(true);

    const deleted = await deleteRoute(
      new Request("http://localhost/api/x", { method: "DELETE" }),
      ctx(chat.id),
    );
    expect(deleted.status).toBe(200);
    expect(generationHub.has(chat.id)).toBe(false);
    await final;
    await waitFor(() => isIdle(chat.id));
    expect(generationHub.has(chat.id)).toBe(false);
    expect(await chatRows()).toEqual([]);
    await waitFor(() => server.openConnections() === 0);
  });
});

describe("PATCH files vs generation", () => {
  it("PATCH files returns 409 while a reply is being generated and stores nothing", async () => {
    const chat = await createChat(userId);
    await replaceFiles(chat.id, [{ path: "src/App.tsx", content: "old" }]);
    const handle = acquireGeneration(chat.id);
    try {
      const res = await patchFiles(
        patch({ files: [{ path: "src/App.tsx", content: "new" }] }),
        ctx(chat.id),
      );
      expect(res.status).toBe(409);
      expect((await res.json()).message).toBe(
        "A reply is already being generated for this chat",
      );
    } finally {
      handle.release();
    }
    expect((await listFiles(chat.id)).files[0]?.content).toBe("old");
    expect(mocks.requestBuild).not.toHaveBeenCalled();
  });

  it("PATCH files releases the generation slot afterwards, also on failure", async () => {
    const chat = await createChat(userId);
    const ok = await patchFiles(
      patch({ files: [{ path: "src/App.tsx", content: "x" }] }),
      ctx(chat.id),
    );
    expect(ok.status).toBe(200);
    expect(isIdle(chat.id)).toBe(true);
    const bad = await patchFiles(
      patch({ files: [{ path: "../evil.ts", content: "x" }] }),
      ctx(chat.id),
    );
    expect(bad.status).toBe(400);
    expect(isIdle(chat.id)).toBe(true);
  });

  it("PATCH files with base64 encoding returns 400", async () => {
    const chat = await createChat(userId);
    const res = await patchFiles(
      patch({
        files: [{ path: "src/App.tsx", content: "eA==", encoding: "base64" }],
      }),
      ctx(chat.id),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/base64/i);
    expect((await listFiles(chat.id)).files).toEqual([]);
  });
});
