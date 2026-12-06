import { readV0Stream } from "v0";
import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/server/http/errors";
import { startEventStream } from "../start-stream";
import type { HptStreamEvent } from "../stream-encoder";

const title = (delta: string) =>
  ({ object: "chat.title", id: "c", delta }) as unknown as HptStreamEvent;

describe("startEventStream", () => {
  it("rethrows an error from the first event instead of building a response", async () => {
    let finalized = false;
    const busy = true;
    async function* source(): AsyncGenerator<HptStreamEvent> {
      try {
        if (busy) {
          throw new HttpError(409, "busy");
        }
        yield title("never");
      } finally {
        finalized = true;
      }
    }
    await expect(startEventStream(source())).rejects.toMatchObject({
      status: 409,
      message: "busy",
    });
    expect(finalized).toBe(true);
  });

  it("replays the first event and continues with the rest", async () => {
    async function* source() {
      yield title("one");
      yield title("two");
    }
    const final = await readV0Stream(await startEventStream(source())).final;
    expect(final.title).toBe("two");
    expect(final.status).toBe("done");
  });

  it("cancelling the body before more is read closes the source", async () => {
    let finalized = false;
    async function* source() {
      try {
        yield title("one");
        await new Promise<never>(() => undefined);
      } finally {
        finalized = true;
      }
    }
    const response = await startEventStream(source());
    await response.body?.cancel();
    await vi.waitFor(() => expect(finalized).toBe(true));
  });

  it("an already aborted signal closes the source", async () => {
    let finalized = false;
    async function* source() {
      try {
        yield title("one");
        yield title("two");
      } finally {
        finalized = true;
      }
    }
    const controller = new AbortController();
    controller.abort();
    const response = await startEventStream(source(), controller.signal);
    await response.body?.cancel();
    await vi.waitFor(() => expect(finalized).toBe(true));
  });
});
