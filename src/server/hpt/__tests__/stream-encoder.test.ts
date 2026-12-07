import type { Message } from "v0";
import { readV0Stream, V0StreamError } from "v0";
import { describe, expect, it, vi } from "vitest";
import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { HttpError } from "@/server/http/errors";
import {
  encodeEventStream,
  type HptStreamEvent,
  partsDelta,
} from "../stream-encoder";

type Parts = Message["parts"];

async function* gen(events: HptStreamEvent[]) {
  for (const event of events) {
    yield event;
  }
}

const now = new Date("2026-01-01T00:00:00Z");

describe("encodeEventStream", () => {
  it("round-trips chat, title, parts and usage through readV0Stream", async () => {
    const textParts: Parts = [{ type: "text", text: "Here you go" }];
    const finalParts: Parts = [
      ...textParts,
      {
        type: "file-edit",
        operation: "create",
        path: "app.tsx",
        content: "export default 1;",
      } as Parts[number],
    ];
    const usage = {
      model: "qwen2.5-coder:7b",
      tokens: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, total: 3 },
      creditsCost: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
      },
    };
    const events = [
      {
        object: "chat",
        id: "chat_1",
        privacy: "private",
        createdAt: now,
        authorId: "u1",
        metadata: {},
        writePermission: true,
      },
      { object: "chat.title", id: "chat_1", delta: "My title" },
      {
        object: "message.parts.chunk",
        id: "msg_1",
        delta: partsDelta([], textParts),
      },
      {
        object: "message.parts.chunk",
        id: "msg_1",
        delta: partsDelta(textParts, finalParts),
      },
      { object: "message.usage", id: "msg_1", messageId: "msg_1", usage },
    ] as unknown as HptStreamEvent[];

    const response = encodeEventStream(gen(events));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const result = readV0Stream(response);
    const final = await result.final;

    expect(final.status).toBe("done");
    expect(final.chat?.id).toBe("chat_1");
    expect(final.title).toBe("My title");
    expect(final.parts).toEqual(finalParts);
    expect(final.usage).toEqual(usage);
  });

  it("error event rejects final with V0StreamError", async () => {
    const events = [
      { object: "error", id: "m1", code: "model_unavailable", message: "down" },
    ] as unknown as HptStreamEvent[];
    const result = readV0Stream(encodeEventStream(gen(events)));
    const error = await result.final.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(V0StreamError);
    expect((error as V0StreamError).code).toBe("model_unavailable");
    expect((error as V0StreamError).message).toBe("down");
  });

  it("aborting the signal closes the response body without throwing", async () => {
    const controller = new AbortController();
    async function* endless() {
      yield {
        object: "chat.title",
        id: "c",
        delta: "t",
      } as unknown as HptStreamEvent;
      await new Promise<never>(() => undefined);
    }
    const response = encodeEventStream(endless(), controller.signal);
    const reader = response.body?.getReader();
    expect(reader).toBeDefined();
    await reader?.read();
    controller.abort();
    const next = await reader?.read();
    expect(next?.done).toBe(true);
  });

  it("calls return() on the upstream iterator after an error frame so its finally runs", async () => {
    let finalized = false;
    async function* failing() {
      try {
        yield {
          object: "error",
          id: "m1",
          message: "down",
        } as unknown as HptStreamEvent;
        yield {
          object: "chat.title",
          id: "c",
          delta: "never",
        } as unknown as HptStreamEvent;
      } finally {
        finalized = true;
      }
    }
    const result = readV0Stream(encodeEventStream(failing()));
    await expect(result.final).rejects.toBeInstanceOf(V0StreamError);
    await vi.waitFor(() => expect(finalized).toBe(true));
  });

  it("ignores events with an unknown object instead of failing the stream", async () => {
    const events = [
      { object: "chat.title", id: "c", delta: "Title" },
      { object: "something.new", id: "c", payload: 1 },
      {
        object: "message.parts.chunk",
        id: "m1",
        delta: partsDelta([], [{ type: "text", text: "hi" }] as Parts),
      },
    ] as unknown as HptStreamEvent[];
    const final = await readV0Stream(encodeEventStream(gen(events))).final;
    expect(final.title).toBe("Title");
    expect(final.parts).toEqual([{ type: "text", text: "hi" }]);
  });

  it("a message snapshot without parts keeps the prior parts", async () => {
    const parts = [{ type: "text", text: "kept" }] as Parts;
    const events = [
      {
        object: "message.parts.chunk",
        id: "m1",
        delta: partsDelta([], parts),
      },
      { object: "message", id: "m1", chatId: "c", role: "assistant" },
    ] as unknown as HptStreamEvent[];
    const final = await readV0Stream(encodeEventStream(gen(events))).final;
    expect(final.parts).toEqual(parts);
  });

  it("maps unknown thrown errors to a generic message and keeps HttpError codes", async () => {
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    async function* throwing(error: Error) {
      yield {
        object: "chat.title",
        id: "c",
        delta: "t",
      } as unknown as HptStreamEvent;
      throw error;
    }
    const raw = Object.assign(new Error('relation "secret_xyz" missing'), {
      code: "42P01",
    });
    const rawError = await readV0Stream(
      encodeEventStream(throwing(raw)),
    ).final.catch((e: unknown) => e);
    expect(rawError).toBeInstanceOf(V0StreamError);
    expect((rawError as V0StreamError).message).toBe(
      "The reply could not be generated.",
    );
    expect((rawError as V0StreamError).code).toBeUndefined();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();

    const known = await readV0Stream(
      encodeEventStream(
        throwing(
          new HttpError(503, "model down", API_ERROR_CODES.modelUnavailable),
        ),
      ),
    ).final.catch((e: unknown) => e);
    expect((known as V0StreamError).message).toBe("model down");
    expect((known as V0StreamError).code).toBe(
      API_ERROR_CODES.modelUnavailable,
    );
  });
});
