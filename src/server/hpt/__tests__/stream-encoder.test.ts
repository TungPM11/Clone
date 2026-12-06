import type { Message } from "v0";
import { readV0Stream, V0StreamError } from "v0";
import { describe, expect, it } from "vitest";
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
});
