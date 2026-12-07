import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/server/http/errors";
import { createGenerationHub } from "../generation-hub";
import { GENERIC_STREAM_ERROR, type HptStreamEvent } from "../stream-encoder";

const ev = (n: number) =>
  ({
    object: "chat.title",
    id: "c",
    delta: String(n),
  }) as unknown as HptStreamEvent;
const label = (e: HptStreamEvent) => (e as unknown as { delta: string }).delta;

function need<T>(value: T | null): T {
  if (value === null) {
    throw new Error("expected a subscription");
  }
  return value;
}

async function collect(it: AsyncIterable<HptStreamEvent>): Promise<string[]> {
  const out: string[] = [];
  for await (const e of it) {
    out.push(label(e));
  }
  return out;
}

/** A source whose events are released by `emit` / `end` / `fail`. */
function controlled() {
  const queue: (IteratorResult<HptStreamEvent> | Error)[] = [];
  let notify: (() => void) | undefined;
  let finalized = false;
  const put = (item: IteratorResult<HptStreamEvent> | Error) => {
    queue.push(item);
    notify?.();
  };
  async function* gen(): AsyncGenerator<HptStreamEvent> {
    try {
      for (;;) {
        while (queue.length === 0) {
          await new Promise<void>((r) => {
            notify = r;
          });
        }
        const item = queue.shift();
        if (item instanceof Error) {
          throw item;
        }
        if (!item || item.done) {
          return;
        }
        yield item.value;
      }
    } finally {
      finalized = true;
    }
  }
  return {
    source: gen(),
    emit: (n: number) => put({ done: false, value: ev(n) }),
    end: () => put({ done: true, value: undefined }),
    fail: (error: Error) => put(error),
    finalized: () => finalized,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("generation hub", () => {
  it("start rethrows an error from the first event and registers nothing", async () => {
    const hub = createGenerationHub();
    const busy = true;
    async function* source(): AsyncGenerator<HptStreamEvent> {
      if (busy) {
        throw new HttpError(409, "busy");
      }
      yield ev(0);
    }
    await expect(hub.start("c", source())).rejects.toMatchObject({
      status: 409,
    });
    expect(hub.has("c")).toBe(false);
    expect(hub.subscribe("c")).toBeNull();
  });

  it("every subscriber replays from the start, then follows live events", async () => {
    const hub = createGenerationHub();
    const src = controlled();
    src.emit(0);
    const first = await hub.start("c", src.source);
    src.emit(1);
    const late = hub.subscribeActive("c");
    expect(late).not.toBeNull();
    const both = Promise.all([
      collect(first),
      collect(late as AsyncIterable<HptStreamEvent>),
    ]);
    src.emit(2);
    src.end();
    expect(await both).toEqual([
      ["0", "1", "2"],
      ["0", "1", "2"],
    ]);
  });

  it("the pump runs to completion with no reader, and detaching one subscriber leaves the others", async () => {
    const hub = createGenerationHub();
    const src = controlled();
    src.emit(0);
    const abandoned = await hub.start("c", src.source);
    const detached = hub.subscribe("c");
    const reader = hub.subscribe("c");
    const firstOfDetached = await detached?.next();
    expect(firstOfDetached?.value && label(firstOfDetached.value)).toBe("0");
    const pending = detached?.next();
    await detached?.return?.();
    expect((await pending)?.done).toBe(true);

    src.emit(1);
    src.end();
    expect(await collect(reader as AsyncIterable<HptStreamEvent>)).toEqual([
      "0",
      "1",
    ]);
    expect(src.finalized()).toBe(true);
    expect(abandoned).toBeDefined();
    expect(hub.subscribeActive("c")).toBeNull();
  });

  it("keeps a finished run for the retention time, then drops it", async () => {
    vi.useFakeTimers();
    const hub = createGenerationHub({ retentionMs: 1000 });
    const src = controlled();
    src.emit(0);
    const sub = await hub.start("c", src.source);
    src.end();
    expect(await collect(sub)).toEqual(["0"]);

    expect(hub.has("c")).toBe(true);
    expect(await collect(need(hub.subscribe("c")))).toEqual(["0"]);
    vi.advanceTimersByTime(999);
    expect(hub.has("c")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(hub.has("c")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("forget drops the entry and its timer; a new run replaces a retained one", async () => {
    vi.useFakeTimers();
    const hub = createGenerationHub({ retentionMs: 1000 });
    const a = controlled();
    a.emit(0);
    await hub.start("c", a.source);
    a.end();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));

    const b = controlled();
    b.emit(5);
    const sub = await hub.start("c", b.source);
    expect(vi.getTimerCount()).toBe(0);
    hub.forget("c");
    expect(hub.has("c")).toBe(false);
    b.emit(6);
    b.end();
    expect(await collect(sub)).toEqual(["5", "6"]);
    expect(vi.getTimerCount()).toBe(0);
    expect(hub.has("c")).toBe(false);
  });

  it("a failing pump without subscribers logs, rejects nothing, and later subscribers get a generic error", async () => {
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      const hub = createGenerationHub();
      const src = controlled();
      src.emit(0);
      await hub.start("c", src.source);
      src.fail(new Error('relation "secret_xyz" missing'));
      await vi.waitFor(() => expect(hub.subscribeActive("c")).toBeNull());
      await new Promise((r) => setTimeout(r, 20));
      expect(rejections).toEqual([]);
      expect(errors).toHaveBeenCalled();

      const late = hub.subscribe("c");
      const seen: string[] = [];
      const error = await (async () => {
        for await (const e of need(late)) {
          seen.push(label(e));
        }
      })().catch((e: unknown) => e);
      expect(seen).toEqual(["0"]);
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).message).toBe(GENERIC_STREAM_ERROR);
      hub.forget("c");
    } finally {
      process.off("unhandledRejection", onRejection);
    }
  });

  it("past the buffer cap the run is no longer resumable (logged once); a subscriber that kept up gets every event", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hub = createGenerationHub({ maxEvents: 4 });
    const src = controlled();
    src.emit(0);
    const early = await hub.start("c", src.source);
    const earlyEvents = collect(early);
    for (let n = 1; n <= 9; n++) {
      src.emit(n);
      await new Promise((r) => setTimeout(r, 0));
    }
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(hub.has("c")).toBe(true);
    expect(hub.subscribeActive("c")).toBeNull();
    expect(hub.subscribe("c")).toBeNull();
    src.end();
    expect(await earlyEvents).toEqual(
      Array.from({ length: 10 }, (_, n) => String(n)),
    );
    expect(warn).toHaveBeenCalledTimes(1);
    hub.forget("c");
  });

  it("a subscriber that fell behind the dropped events ends with a readable error instead of a gap", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hub = createGenerationHub({ maxEvents: 4 });
    const src = controlled();
    src.emit(0);
    const slow = await hub.start("c", src.source);
    const first = await slow.next();
    expect(first.value && label(first.value)).toBe("0");
    for (let n = 1; n <= 9; n++) {
      src.emit(n);
    }
    await vi.waitFor(() => expect(hub.subscribeActive("c")).toBeNull());
    src.end();
    const error = await slow.next().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).message).toMatch(/reload/i);
    hub.forget("c");
  });
});
