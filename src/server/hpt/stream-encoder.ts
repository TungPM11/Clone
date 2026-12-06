/**
 * Spike notes: the v0 stream wire contract
 *
 * The browser (`readV0Stream` from `v0`, used by `@v0-sdk/react`'s
 * `V0Transport` and `consumeV0MessageStream`) does NOT parse raw
 * `ChatStreamEvent` / `MessageStreamEvent` JSON. It parses the format that
 * `V0StreamResult.toResponse()` produces: the SDK reduces the raw events
 * server side and forwards the running snapshot.
 *
 * Wire format (each frame ends with a blank line, `\n\n`):
 *   event: update\ndata: <V0StreamUpdate JSON>   one per raw event
 *   event: done\ndata: <V0StreamFinal JSON>      last frame, the final snapshot
 *   event: error\ndata: {message, code?, id?}    failure; final rejects with
 *                                                V0StreamError (code kept)
 * A frame with no `event:` line is treated as `update`. Any other frame names
 * are ignored. The end of the stream is marked by `done` (or `error`); closing
 * the body without either makes `final` resolve with the last update, and
 * throws "ended before sending an event" if there was none.
 *
 * Reducer (mirrors the SDK's, keyed on `event.object`):
 *   chat                 -> chat = event minus `object`
 *   chat.title           -> title = event.delta (full title, not a diff)
 *   message              -> message = event minus `object`; parts/usage taken
 *                           from it (the snapshot variant of the union)
 *   message.parts.chunk  -> parts = jsondiffpatch.patch(clone(parts), delta)
 *   message.usage        -> usage = event.usage
 *   error                -> throws V0StreamError(message, {code, id})
 * Every update carries `{status: "streaming", event, parts, ...}`; the client
 * (`toMessageSnapshot`) needs `message` or `event.id` to know the message id,
 * so a parts chunk or usage event alone is enough for an assistant message.
 * Recommended order: chat, chat.title, message.parts.chunk (repeat),
 * message.usage, then the encoder appends `done`.
 *
 * Deltas are jsondiffpatch deltas against the previous parts array, applied
 * with `create({})` defaults, so partsDelta uses the same default instance.
 */

import { create } from "jsondiffpatch";
import type { Message, V0StreamEvent } from "v0";

export type HptStreamEvent = V0StreamEvent;

const differ = create({});
const noop = () => undefined;

export function partsDelta(
  prev: Message["parts"],
  next: Message["parts"],
): unknown {
  return differ.diff(prev, next);
}

type Snapshot = {
  status: "streaming";
  event: HptStreamEvent;
  chat?: Record<string, unknown>;
  message?: Record<string, unknown>;
  title?: string;
  parts: Message["parts"];
  usage?: Message["usage"];
};

type LooseEvent = { object: string } & Record<string, unknown>;

function withoutObject(event: LooseEvent): Record<string, unknown> {
  const { object: _object, ...rest } = event;
  return rest;
}

class StreamFailure extends Error {
  code?: string;
  id?: string;
  constructor(message: string, code?: string, id?: string) {
    super(message);
    this.code = code;
    this.id = id;
  }
}

function reduce(prev: Snapshot | undefined, event: HptStreamEvent): Snapshot {
  const loose = event as unknown as LooseEvent;
  const base: Snapshot = prev
    ? { ...prev, event }
    : { status: "streaming", event, parts: [] };
  switch (loose.object) {
    case "chat":
      return { ...base, chat: withoutObject(loose) };
    case "chat.title": {
      const title = loose.delta as string;
      return {
        ...base,
        title,
        chat: base.chat ? { ...base.chat, title } : base.chat,
      };
    }
    case "message": {
      const message = withoutObject(loose);
      return {
        ...base,
        message,
        parts: message.parts as Message["parts"],
        usage: message.usage as Message["usage"],
      };
    }
    case "message.parts.chunk": {
      const parts = differ.patch(
        differ.clone(base.parts) as Message["parts"],
        loose.delta as never,
      ) as Message["parts"];
      return {
        ...base,
        parts,
        message: base.message ? { ...base.message, parts } : base.message,
      };
    }
    case "message.usage": {
      const usage = loose.usage as Message["usage"];
      return {
        ...base,
        usage,
        message: base.message ? { ...base.message, usage } : base.message,
      };
    }
    default:
      throw new StreamFailure(
        typeof loose.message === "string" ? loose.message : "stream failed",
        typeof loose.code === "string" ? loose.code : undefined,
        typeof loose.id === "string" ? loose.id : undefined,
      );
  }
}

function failurePayload(error: unknown) {
  const failure = error as Partial<StreamFailure> | undefined;
  return {
    message: error instanceof Error ? error.message : "stream failed",
    code: failure?.code,
    id: failure?.id,
  };
}

function frame(name: "update" | "done" | "error", data: unknown): Uint8Array {
  return new TextEncoder().encode(
    `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`,
  );
}

export function encodeEventStream(
  events: AsyncIterable<HptStreamEvent>,
  signal?: AbortSignal,
): Response {
  const iterator = events[Symbol.asyncIterator]();
  let snapshot: Snapshot | undefined;
  let closed = false;
  let onAbort: (() => void) | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = () => {
        if (closed) {
          return;
        }
        closed = true;
        if (onAbort) {
          signal?.removeEventListener("abort", onAbort);
        }
        try {
          controller.close();
        } catch {
          return;
        }
      };
      onAbort = () => {
        finish();
        Promise.resolve(iterator.return?.()).catch(noop);
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
    },
    async pull(controller) {
      if (closed) {
        return;
      }
      const close = () => {
        if (closed) {
          return;
        }
        closed = true;
        if (onAbort) {
          signal?.removeEventListener("abort", onAbort);
        }
        controller.close();
      };
      try {
        const next = await iterator.next();
        if (closed) {
          return;
        }
        if (next.done) {
          if (snapshot) {
            controller.enqueue(frame("done", { ...snapshot, status: "done" }));
          }
          close();
          return;
        }
        snapshot = reduce(snapshot, next.value);
        controller.enqueue(frame("update", snapshot));
      } catch (error) {
        if (closed) {
          return;
        }
        controller.enqueue(frame("error", failurePayload(error)));
        close();
      }
    },
    cancel() {
      closed = true;
      if (onAbort) {
        signal?.removeEventListener("abort", onAbort);
      }
      return Promise.resolve(iterator.return?.()).then(noop);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
