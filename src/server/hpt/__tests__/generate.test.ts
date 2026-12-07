import { and, eq } from "drizzle-orm";
import { create } from "jsondiffpatch";
import type { Message } from "v0";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { getDb } from "@/server/db/connection";
import {
  createChat,
  getChat,
  listFiles,
  upsertFiles,
} from "@/server/db/queries/hpt-store";
import {
  insertSkill,
  setSkillEnabled,
} from "@/server/db/queries/plugins-store";
import { hpt_messages } from "@/server/db/schema";
import { HttpError } from "@/server/http/errors";
import { createTestUser, resetDb } from "@/test/db";
import {
  type FakeModelServer,
  startFakeModelServer,
} from "@/test/fake-model-server";
import { generateReply } from "../generate";
import { acquireGeneration, stopGeneration } from "../generation-registry";
import { MAX_FILES } from "../limits";
import { type ChatTurn, streamModel } from "../model";
import { EDIT_REMINDER } from "../prompt";
import type { HptStreamEvent } from "../stream-encoder";

// Lets a test make upsertFiles reject (a save failing mid-reply).
const store = vi.hoisted(() => ({
  upsertError: undefined as Error | undefined,
}));
vi.mock("@/server/db/queries/hpt-store", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/db/queries/hpt-store")>();
  return {
    ...actual,
    upsertFiles: (...args: Parameters<typeof actual.upsertFiles>) =>
      store.upsertError
        ? Promise.reject(store.upsertError)
        : actual.upsertFiles(...args),
  };
});

// Lets a test make listEnabledSkillsForPrompt reject (the skills table failing).
const skillsStore = vi.hoisted(() => ({
  loadError: undefined as Error | undefined,
}));
vi.mock("@/server/db/queries/plugins-store", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/db/queries/plugins-store")>();
  return {
    ...actual,
    listEnabledSkillsForPrompt: (
      ...args: Parameters<typeof actual.listEnabledSkillsForPrompt>
    ) =>
      skillsStore.loadError
        ? Promise.reject(skillsStore.loadError)
        : actual.listEnabledSkillsForPrompt(...args),
  };
});

type Parts = Message["parts"];
type Loose = { object: string } & Record<string, unknown>;
type FileEdit = Extract<Parts[number], { type: "file-edit" }>;

const FENCE = "```";
const block = (path: string, content: string) =>
  `${FENCE}tsx\n// file: ${path}\n${content}\n${FENCE}\n`;

let userId: string;
let chatId: string;
const servers: FakeModelServer[] = [];

beforeEach(async () => {
  await resetDb();
  userId = await createTestUser();
  chatId = (await createChat(userId)).id;
});

afterEach(async () => {
  store.upsertError = undefined;
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

interface FakeOptions {
  /** After the last chunk, wait until the signal aborts. */
  hang?: boolean;
  /** Called once the fake is hanging. */
  onHang?: () => unknown;
  /** Thrown after the last chunk. */
  error?: Error;
  /** Receives the turns and signal of every call. */
  calls?: { turns: ChatTurn[]; signal?: AbortSignal }[];
}

function fakeModel(chunks: string[], opts: FakeOptions = {}) {
  return async function* fake(
    turns: ChatTurn[],
    options: { signal?: AbortSignal } = {},
  ): AsyncGenerator<string, void, undefined> {
    const { signal } = options;
    opts.calls?.push({ turns, signal });
    for (const chunk of chunks) {
      if (signal?.aborted) {
        return;
      }
      yield chunk;
    }
    if (opts.error) {
      throw opts.error;
    }
    if (opts.hang) {
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        signal?.addEventListener("abort", () => resolve(), { once: true });
        Promise.resolve(opts.onHang?.()).catch(() => undefined);
      });
    }
  } as unknown as typeof streamModel;
}

/** Split text into chunks of `size` characters (exercises the parser). */
function chunked(text: string, size = 7): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) {
    out.push(text.slice(i, i + size));
  }
  return out;
}

async function collect(gen: AsyncIterable<HptStreamEvent>): Promise<Loose[]> {
  const out: Loose[] = [];
  for await (const event of gen) {
    out.push(event as unknown as Loose);
  }
  return out;
}

const differ = create({});

/** Rebuild the parts the client sees by applying every delta in order. */
function clientParts(events: Loose[]): Parts {
  let parts: Parts = [];
  for (const event of events) {
    if (event.object === "message.parts.chunk") {
      expect(event.delta).toBeDefined();
      parts = differ.patch(
        differ.clone(parts) as Parts,
        event.delta as never,
      ) as Parts;
    }
  }
  return parts;
}

async function assistantRow() {
  const [row] = await getDb()
    .select()
    .from(hpt_messages)
    .where(
      and(eq(hpt_messages.chat_id, chatId), eq(hpt_messages.role, "assistant")),
    );
  if (!row) {
    throw new Error("no assistant message");
  }
  return row;
}

async function fileMap(): Promise<Record<string, string>> {
  const { files } = await listFiles(chatId);
  return Object.fromEntries(files.map((f) => [f.path, f.content]));
}

const fileEdits = (parts: Parts) =>
  parts.filter((p): p is FileEdit => p.type === "file-edit");

describe("generateReply", () => {
  it("creates files from file blocks and finishes done", async () => {
    const onFilesChanged = vi.fn();
    const reply = `Here is your app.\n\n${block(
      "src/App.tsx",
      "export default function App() {}",
    )}\n${block("src/lib/util.ts", "export const x = 1;")}\nDone.`;

    const events = await collect(
      generateReply(
        { chatId, message: "Build an app" },
        { streamModel: fakeModel(chunked(reply)), onFilesChanged },
      ),
    );

    expect(events[0]).toMatchObject({ object: "chat", id: chatId });
    expect(events.some((e) => e.object === "error")).toBe(false);
    expect(await fileMap()).toEqual({
      "src/App.tsx": "export default function App() {}\n",
      "src/lib/util.ts": "export const x = 1;\n",
    });

    const row = await assistantRow();
    expect(row.status).toBe("done");
    expect(row.content).toContain("Here is your app.");
    expect(row.content).toContain("Done.");
    expect(row.content).not.toContain(FENCE);
    const parts = row.parts as Parts;
    expect(clientParts(events)).toEqual(parts);
    expect(parts[0]).toMatchObject({ type: "text", text: row.content });
    expect(
      fileEdits(parts).map((p) => [p.operation, p.path, !!p.finishedAt]),
    ).toEqual([
      ["create", "src/App.tsx", true],
      ["create", "src/lib/util.ts", true],
    ]);
    expect(onFilesChanged).toHaveBeenCalledTimes(1);
    expect(onFilesChanged).toHaveBeenCalledWith(chatId);

    const users = await getDb()
      .select()
      .from(hpt_messages)
      .where(
        and(eq(hpt_messages.chat_id, chatId), eq(hpt_messages.role, "user")),
      );
    expect(users.map((u) => [u.content, u.status])).toEqual([
      ["Build an app", "done"],
    ]);
    expect(users[0]?.created_at.getTime()).toBeLessThan(
      row.created_at.getTime(),
    );
  });

  it("prose-only reply saves the text, leaves files unchanged, status done", async () => {
    await upsertFiles(chatId, [{ path: "src/App.tsx", content: "good" }]);
    const onFilesChanged = vi.fn();

    const events = await collect(
      generateReply(
        { chatId, message: "What does this do?" },
        {
          streamModel: fakeModel(["It renders ", "a counter."]),
          onFilesChanged,
        },
      ),
    );

    const row = await assistantRow();
    expect(row.status).toBe("done");
    expect(row.content).toBe("It renders a counter.");
    expect(fileEdits(row.parts as Parts)).toEqual([]);
    expect(clientParts(events)).toEqual(row.parts);
    expect(await fileMap()).toEqual({ "src/App.tsx": "good" });
    expect(onFilesChanged).not.toHaveBeenCalled();
    expect(events.some((e) => e.object === "error")).toBe(false);
  });

  it("stream that ends inside an unclosed block discards that file, keeps earlier closed files, status error, emits error event with code model_truncated", async () => {
    await upsertFiles(chatId, [{ path: "src/App.tsx", content: "good" }]);
    const onFilesChanged = vi.fn();
    const reply = `${block("src/A.tsx", "a")}${FENCE}tsx\n// file: src/App.tsx\nexport default function Broken(`;

    const events = await collect(
      generateReply(
        { chatId, message: "Change it" },
        { streamModel: fakeModel(chunked(reply)), onFilesChanged },
      ),
    );

    expect(await fileMap()).toEqual({
      "src/A.tsx": "a\n",
      "src/App.tsx": "good",
    });
    const row = await assistantRow();
    expect(row.status).toBe("error");
    expect(fileEdits(row.parts as Parts).map((p) => p.path)).toEqual([
      "src/A.tsx",
    ]);
    expect(clientParts(events)).toEqual(row.parts);
    const last = events.at(-1);
    expect(last).toMatchObject({
      object: "error",
      id: row.id,
      code: "model_truncated",
    });
    expect(typeof last?.message).toBe("string");
    expect(onFilesChanged).toHaveBeenCalledTimes(1);
  });

  it("aborting mid-stream sets status stopped and keeps already-closed files", async () => {
    const onFilesChanged = vi.fn();
    let stopped: boolean | undefined;
    const reply = `Working.\n${block("src/A.tsx", "a")}${FENCE}tsx\n// file: src/B.tsx\nhalf`;
    const model = fakeModel(chunked(reply), {
      hang: true,
      onHang: async () => {
        const row = await assistantRow();
        stopped = stopGeneration(chatId, row.id);
      },
    });

    const events = await collect(
      generateReply(
        { chatId, message: "Go" },
        { streamModel: model, onFilesChanged },
      ),
    );

    expect(stopped).toBe(true);
    const row = await assistantRow();
    expect(row.status).toBe("stopped");
    expect(await fileMap()).toEqual({ "src/A.tsx": "a\n" });
    expect(fileEdits(row.parts as Parts).map((p) => p.path)).toEqual([
      "src/A.tsx",
    ]);
    expect(clientParts(events)).toEqual(row.parts);
    expect(events.some((e) => e.object === "error")).toBe(false);
    expect(onFilesChanged).toHaveBeenCalledTimes(1);
    expect(stopGeneration(chatId, row.id)).toBe(false);
  });

  it("a second concurrent generation on the same chat throws 409", async () => {
    const first = generateReply(
      { chatId, message: "one" },
      { streamModel: fakeModel([], { hang: true }) },
    );
    await first.next();

    const second = generateReply(
      { chatId, message: "two" },
      { streamModel: fakeModel(["x"]) },
    );
    const error = await second.next().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({
      status: 409,
      message: "A reply is already being generated for this chat",
    });

    await first.return(undefined);
    const handle = acquireGeneration(chatId);
    handle.release();
  });

  it("hostile paths are skipped and never written to hpt_files", async () => {
    const hostile = [
      "../evil.ts",
      "/etc/passwd",
      "C:/Windows/x.ts",
      "node_modules/react/index.js",
      ".git/config",
      `${"a".repeat(500)}.ts`,
    ];
    const reply =
      hostile.map((p) => block(p, "pwned")).join("") +
      block("src/App.tsx", "ok");

    const events = await collect(
      generateReply(
        { chatId, message: "Hack" },
        { streamModel: fakeModel(chunked(reply, 13)) },
      ),
    );

    expect(await fileMap()).toEqual({ "src/App.tsx": "ok\n" });
    const row = await assistantRow();
    expect(row.status).toBe("done");
    expect(fileEdits(row.parts as Parts).map((p) => p.path)).toEqual([
      "src/App.tsx",
    ]);
    expect(clientParts(events)).toEqual(row.parts);
    expect(row.content).not.toContain("pwned");
  });

  it("files the sandbox cannot build are rejected at file-end, not stored, with a note in the prose", async () => {
    const onFilesChanged = vi.fn();
    const reply = `Here you go.\n${block("package.json", '{"name":"x"}')}${block(
      "index.html",
      "<html></html>",
    )}${block("src/App.tsx", "ok")}All set.`;

    const events = await collect(
      generateReply(
        { chatId, message: "Build" },
        { streamModel: fakeModel(chunked(reply, 11)), onFilesChanged },
      ),
    );

    expect(await fileMap()).toEqual({ "src/App.tsx": "ok\n" });
    const row = await assistantRow();
    expect(row.status).toBe("done");
    expect(fileEdits(row.parts as Parts).map((p) => p.path)).toEqual([
      "src/App.tsx",
    ]);
    expect(clientParts(events)).toEqual(row.parts);
    expect(row.content).toContain("Here you go.");
    expect(row.content).toContain("All set.");
    expect(row.content).toMatch(/not saved.*package\.json/i);
    expect(row.content).toMatch(/not saved.*index\.html/i);
    expect(events.some((e) => e.object === "error")).toBe(false);
    expect(onFilesChanged).toHaveBeenCalledTimes(1);
  });

  it("a path differing only in letter case from a stored file is rejected", async () => {
    await upsertFiles(chatId, [{ path: "src/App.tsx", content: "good" }]);
    const onFilesChanged = vi.fn();

    await collect(
      generateReply(
        { chatId, message: "Edit" },
        {
          streamModel: fakeModel([block("src/app.tsx", "clash")]),
          onFilesChanged,
        },
      ),
    );

    expect(await fileMap()).toEqual({ "src/App.tsx": "good" });
    const row = await assistantRow();
    expect(row.status).toBe("done");
    expect(fileEdits(row.parts as Parts)).toEqual([]);
    expect(row.content).toMatch(/not saved.*src\/app\.tsx/i);
    expect(onFilesChanged).not.toHaveBeenCalled();
  });

  it("enforces MAX_FILES for the whole project across replies, updates still work", async () => {
    await upsertFiles(
      chatId,
      Array.from({ length: MAX_FILES - 1 }, (_, i) => ({
        path: `src/f${i}.ts`,
        content: "x",
      })),
    );

    await collect(
      generateReply(
        { chatId, message: "More" },
        {
          streamModel: fakeModel([
            block("src/last.ts", "1"),
            block("src/over.ts", "2"),
            block("src/f0.ts", "updated"),
          ]),
        },
      ),
    );

    const files = await fileMap();
    expect(Object.keys(files)).toHaveLength(MAX_FILES);
    expect(files["src/last.ts"]).toBe("1\n");
    expect(files["src/over.ts"]).toBeUndefined();
    expect(files["src/f0.ts"]).toBe("updated\n");
    const row = await assistantRow();
    expect(fileEdits(row.parts as Parts).map((p) => p.path)).toEqual([
      "src/last.ts",
      "src/f0.ts",
    ]);
    expect(row.content).toMatch(/not saved.*too many files/i);
  });

  it("onFilesChanged is called once when at least one file was saved, never when none were", async () => {
    const saved = vi.fn();
    await collect(
      generateReply(
        { chatId, message: "two files" },
        {
          streamModel: fakeModel([
            block("src/a.ts", "1"),
            block("src/b.ts", "2"),
          ]),
          onFilesChanged: saved,
        },
      ),
    );
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved).toHaveBeenCalledWith(chatId);

    const none = vi.fn();
    const other = (await createChat(userId)).id;
    await collect(
      generateReply(
        { chatId: other, message: "nothing" },
        {
          streamModel: fakeModel(["Just words. ", block("../x.ts", "bad")]),
          onFilesChanged: none,
        },
      ),
    );
    expect(none).not.toHaveBeenCalled();

    const failed = vi.fn();
    const third = (await createChat(userId)).id;
    await collect(
      generateReply(
        { chatId: third, message: "down" },
        {
          streamModel: fakeModel([], {
            error: new HttpError(503, "down", API_ERROR_CODES.modelUnavailable),
          }),
          onFilesChanged: failed,
        },
      ),
    );
    expect(failed).not.toHaveBeenCalled();
  });

  it("existing path is reported as file-edit operation update", async () => {
    await upsertFiles(chatId, [{ path: "src/App.tsx", content: "old" }]);

    await collect(
      generateReply(
        { chatId, message: "Edit" },
        {
          streamModel: fakeModel([
            block("src/App.tsx", "new"),
            block("src/New.tsx", "n"),
          ]),
        },
      ),
    );

    const row = await assistantRow();
    expect(
      fileEdits(row.parts as Parts).map((p) => [p.operation, p.path]),
    ).toEqual([
      ["update", "src/App.tsx"],
      ["create", "src/New.tsx"],
    ]);
    expect(await fileMap()).toEqual({
      "src/App.tsx": "new\n",
      "src/New.tsx": "n\n",
    });
  });

  it("duplicate paths in one reply: the later block wins", async () => {
    await collect(
      generateReply(
        { chatId, message: "Twice" },
        {
          streamModel: fakeModel([
            block("src/App.tsx", "first"),
            block("src/App.tsx", "second"),
          ]),
        },
      ),
    );

    expect(await fileMap()).toEqual({ "src/App.tsx": "second\n" });
    const row = await assistantRow();
    expect(
      fileEdits(row.parts as Parts).map((p) => [p.operation, p.path]),
    ).toEqual([
      ["create", "src/App.tsx"],
      ["update", "src/App.tsx"],
    ]);
  });

  it("model unavailable sets status error and emits an error event", async () => {
    const message = "The model server is unavailable";
    const events = await collect(
      generateReply(
        { chatId, message: "Hi" },
        {
          streamModel: fakeModel([], {
            error: new HttpError(
              503,
              message,
              API_ERROR_CODES.modelUnavailable,
            ),
          }),
        },
      ),
    );

    const row = await assistantRow();
    expect(row.status).toBe("error");
    expect(events.at(-1)).toEqual({
      object: "error",
      id: row.id,
      message,
      code: API_ERROR_CODES.modelUnavailable,
    });
    expect(clientParts(events)).toEqual(row.parts);
    acquireGeneration(chatId).release();
  });

  it("a consumer that stops early releases the chat and aborts the model request", async () => {
    const calls: FakeOptions["calls"] = [];
    const gen = generateReply(
      { chatId, message: "Hi" },
      { streamModel: fakeModel(["Hello"], { hang: true, calls }) },
    );

    for await (const event of gen) {
      const e = event as unknown as Loose;
      if (
        e.object === "message.parts.chunk" &&
        JSON.stringify(e.delta).includes("Hello")
      ) {
        break;
      }
    }

    expect(calls[0]?.signal?.aborted).toBe(true);
    const row = await assistantRow();
    expect(row.status).toBe("stopped");
    expect(row.content).toBe("Hello");
    acquireGeneration(chatId).release();
  });

  it("saves the user and assistant messages before yielding the chat event", async () => {
    const gen = generateReply(
      { chatId, message: "Make a button", newChat: true },
      { streamModel: fakeModel(["Ok."], { hang: true }) },
    );

    const first = await gen.next();
    expect(first.value).toMatchObject({ object: "chat", id: chatId });

    const rows = await getDb()
      .select()
      .from(hpt_messages)
      .where(eq(hpt_messages.chat_id, chatId));
    expect(rows.map((r) => [r.role, r.status, r.content]).sort()).toEqual([
      ["assistant", "streaming", ""],
      ["user", "done", "Make a button"],
    ]);

    await gen.return(undefined);
    expect((await assistantRow()).status).toBe("stopped");
  });

  it("the caller's signal aborts the generation with status stopped", async () => {
    const controller = new AbortController();
    const events = await collect(
      generateReply(
        { chatId, message: "Hi", signal: controller.signal },
        {
          streamModel: fakeModel(["Hel", "lo"], {
            hang: true,
            onHang: () => controller.abort(),
          }),
        },
      ),
    );

    const row = await assistantRow();
    expect(row.status).toBe("stopped");
    expect(row.content).toBe("Hello");
    expect(events.some((e) => e.object === "error")).toBe(false);
  });

  it("a new chat gets a title from the first 60 characters of the message", async () => {
    const message = `  ${"Build me a todo app with dark mode and drag and drop ".repeat(3)}`;
    const events = await collect(
      generateReply(
        { chatId, message, newChat: true },
        { streamModel: fakeModel(["Ok."]) },
      ),
    );

    const title = message.trim().slice(0, 60).trim();
    expect(events[0]).toMatchObject({ object: "chat", id: chatId });
    expect(events[1]).toEqual({
      object: "chat.title",
      id: chatId,
      delta: title,
    });
    expect((await getChat(chatId))?.title).toBe(title);
  });

  it("sends prior messages and current files to the model", async () => {
    await upsertFiles(chatId, [{ path: "src/App.tsx", content: "APP" }]);
    await collect(
      generateReply(
        { chatId, message: "first question" },
        { streamModel: fakeModel(["first answer"]) },
      ),
    );
    const calls: FakeOptions["calls"] = [];
    await collect(
      generateReply(
        { chatId, message: "second question" },
        { streamModel: fakeModel(["ok"], { calls }) },
      ),
    );

    const turns = calls[0]?.turns ?? [];
    expect(turns.at(-1)).toEqual({
      role: "user",
      content: `second question

${EDIT_REMINDER}`,
    });
    expect(turns.slice(-3, -1)).toEqual([
      { role: "user", content: "first question" },
      { role: "assistant", content: "first answer" },
    ]);
    expect(turns.some((t) => t.content.includes("APP"))).toBe(true);
  });

  it("coalesces many small text chunks into few deltas", async () => {
    const text = "x".repeat(300);
    const events = await collect(
      generateReply(
        { chatId, message: "Hi" },
        { streamModel: fakeModel(text.split("")) },
      ),
    );

    const chunks = events.filter((e) => e.object === "message.parts.chunk");
    expect(chunks.length).toBeLessThan(10);
    expect(clientParts(events)[0]).toMatchObject({ type: "text", text });
  });

  it("keeps the request within MODEL_CONTEXT_CHARS (non-system chars) plus the system prompt", async () => {
    vi.stubEnv("MODEL_CONTEXT_CHARS", "2000");
    try {
      await upsertFiles(chatId, [
        { path: "src/App.tsx", content: "A".repeat(3000) },
        { path: "src/components/Hero.tsx", content: "H".repeat(1200) },
      ]);
      const server = await startFakeModelServer(["Done."]);
      servers.push(server);
      await collect(
        generateReply(
          { chatId, message: "change the heading" },
          {
            streamModel: (turns, opts) =>
              streamModel(turns, {
                ...opts,
                config: { baseUrl: server.baseUrl, model: "qwen2.5-coder:7b" },
              }),
          },
        ),
      );
      const sent = (server.requests[0] as { messages: ChatTurn[] }).messages;
      const nonSystem = sent
        .filter((m) => m.role !== "system")
        .reduce((sum, m) => sum + m.content.length, 0);
      expect(nonSystem).toBeLessThanOrEqual(2000);
      const text = sent.map((m) => m.content).join("\n");
      expect(text).not.toContain("A".repeat(3000));
      expect(text).toContain("src/App.tsx");
      expect(text).toContain("src/components/Hero.tsx");
      expect(sent.at(-1)?.content.startsWith("change the heading")).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("a model error sent mid-stream marks the reply error, not done", async () => {
    const server = await startFakeModelServer([
      "Partial answer",
      { error: "llama runner process has terminated" },
    ]);
    servers.push(server);

    const events = await collect(
      generateReply(
        { chatId, message: "Build" },
        {
          streamModel: (turns, opts) =>
            streamModel(turns, {
              ...opts,
              config: { baseUrl: server.baseUrl, model: "qwen2.5-coder:7b" },
            }),
        },
      ),
    );

    const row = await assistantRow();
    expect(row.status).toBe("error");
    expect(events.at(-1)).toMatchObject({
      object: "error",
      code: API_ERROR_CODES.modelUnavailable,
      message: expect.stringContaining("llama runner process has terminated"),
    });
  });

  it("streams end to end through the real model client", async () => {
    const server = await startFakeModelServer(
      chunked(`Made it.\n${block("src/App.tsx", "export {}")}`, 5),
      { splitLines: true },
    );
    servers.push(server);
    const onFilesChanged = vi.fn();

    const events = await collect(
      generateReply(
        { chatId, message: "Build" },
        {
          streamModel: (turns, opts) =>
            streamModel(turns, {
              ...opts,
              config: { baseUrl: server.baseUrl, model: "qwen2.5-coder:7b" },
            }),
          onFilesChanged,
        },
      ),
    );

    expect(await fileMap()).toEqual({ "src/App.tsx": "export {}\n" });
    const row = await assistantRow();
    expect(row.status).toBe("done");
    expect(row.content).toBe("Made it.");
    expect(clientParts(events)).toEqual(row.parts);
    expect(onFilesChanged).toHaveBeenCalledTimes(1);
    expect(server.requests).toHaveLength(1);
    const until = Date.now() + 2000;
    while (server.openConnections() > 0 && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(server.openConnections()).toBe(0);
  });

  it("a save that fails mid-reply aborts the model stream even if the consumer stops at the error event", async () => {
    const server = await startFakeModelServer(
      [block("src/A.tsx", "a"), "More text", " that keeps coming"],
      { hang: true },
    );
    servers.push(server);
    store.upsertError = new Error("disk full");
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const signals: (AbortSignal | undefined)[] = [];

    const gen = generateReply(
      { chatId, message: "Build" },
      {
        streamModel: (turns, opts) => {
          signals.push(opts?.signal);
          return streamModel(turns, {
            ...opts,
            config: { baseUrl: server.baseUrl, model: "qwen2.5-coder:7b" },
          });
        },
      },
    );
    // Read like encodeEventStream: stop at the error event, never return().
    let last: Loose | undefined;
    for (;;) {
      const next = await gen.next();
      if (next.done) {
        break;
      }
      last = next.value as unknown as Loose;
      if (last.object === "error") {
        break;
      }
    }

    expect(last).toMatchObject({ object: "error" });
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
    const row = await assistantRow();
    expect(row.status).toBe("error");
    expect(signals[0]?.aborted).toBe(true);
    const until = Date.now() + 2000;
    while (server.openConnections() > 0 && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(server.openConnections()).toBe(0);
    acquireGeneration(chatId).release();
  });
});

describe("generateReply with skills", () => {
  const skillInput = (slug: string, name: string) => ({
    slug,
    name,
    description: `Describes ${name}`,
    content: `---\nname: ${name}\n---\nSecret body of ${name}.`,
    source: "custom" as const,
    catalogId: null,
  });

  async function send(): Promise<{ system: string; all: string }> {
    const server = await startFakeModelServer(["Done."]);
    servers.push(server);
    const events = await collect(
      generateReply(
        { chatId, message: "Build a page" },
        {
          streamModel: (turns, opts) =>
            streamModel(turns, {
              ...opts,
              config: { baseUrl: server.baseUrl, model: "qwen2.5-coder:7b" },
            }),
        },
      ),
    );
    expect(events.some((e) => e.object === "error")).toBe(false);
    expect((await assistantRow()).status).toBe("done");
    const sent = (server.requests[0] as { messages: ChatTurn[] }).messages;
    return {
      system: sent[0]?.content ?? "",
      all: sent.map((m) => m.content).join("\n"),
    };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    skillsStore.loadError = undefined;
  });

  it("generateReply loads the owner's enabled skills: enabled present, DISABLED and another user's absent", async () => {
    const mine = await insertSkill(userId, skillInput("on", "Brand Voice"));
    const off = await insertSkill(userId, skillInput("off", "Disabled One"));
    await setSkillEnabled(userId, off.id, false);
    const other = await createTestUser();
    await insertSkill(other, skillInput("theirs", "Foreign Skill"));
    expect(mine.enabled).toBe(true);

    const { system, all } = await send();
    expect(system).toContain("Active skills");
    expect(system).toContain("- Brand Voice: Describes Brand Voice");
    expect(all).not.toContain("Disabled One");
    expect(all).not.toContain("Foreign Skill");
  });

  it("SKILLS_CHARS=0 removes the skills from the prompt", async () => {
    await insertSkill(userId, skillInput("on", "Brand Voice"));
    vi.stubEnv("SKILLS_CHARS", "0");
    const { system } = await send();
    expect(system).not.toContain("Brand Voice");
    expect(system).not.toContain("Active skills");
  });

  it("a DB failure while loading skills still completes the reply and logs no content", async () => {
    await insertSkill(userId, skillInput("on", "Brand Voice"));
    skillsStore.loadError = new Error("connection reset: Secret body");
    const error = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { system } = await send();
    expect(system).not.toContain("Brand Voice");
    const logged = JSON.stringify([...error.mock.calls, ...warn.mock.calls]);
    expect(logged).not.toContain("Brand Voice");
    expect(logged).not.toContain("Secret body");
    expect(error.mock.calls.length + warn.mock.calls.length).toBeGreaterThan(0);
    error.mockRestore();
    warn.mockRestore();
  });
});
