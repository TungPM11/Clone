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
import { HttpError } from "@/server/http/errors";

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

/** The next snapshot; undefined for an event kind it does not know (skipped). */
function reduce(
  prev: Snapshot | undefined,
  event: HptStreamEvent,
): Snapshot | undefined {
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
    case "message":
      return withMessage(base, withoutObject(loose));
    case "message.parts.chunk":
      return withMessageField(base, {
        parts: differ.patch(
          differ.clone(base.parts) as Message["parts"],
          loose.delta as never,
        ) as Message["parts"],
      });
    case "message.usage":
      return withMessageField(base, {
        usage: loose.usage as Message["usage"],
      });
    case "error":
      throw toStreamFailure(loose);
    default:
      // An event kind this encoder does not know must not end the stream.
      return undefined;
  }
}

/** A message snapshot without parts/usage keeps what was streamed so far. */
function withMessage(
  base: Snapshot,
  message: Record<string, unknown>,
): Snapshot {
  const parts = (message.parts as Message["parts"]) ?? base.parts;
  const usage = (message.usage as Message["usage"]) ?? base.usage;
  return { ...base, message: { ...message, parts }, parts, usage };
}

/** Sets parts or usage, mirrored into the message snapshot if there is one. */
function withMessageField(
  base: Snapshot,
  field: Pick<Snapshot, "parts"> | Pick<Snapshot, "usage">,
): Snapshot {
  return {
    ...base,
    ...field,
    message: base.message ? { ...base.message, ...field } : base.message,
  };
}

function toStreamFailure(event: LooseEvent): StreamFailure {
  const text = (value: unknown) =>
    typeof value === "string" ? value : undefined;
  return new StreamFailure(
    text(event.message) ?? "stream failed",
    text(event.code),
    text(event.id),
  );
}

export const GENERIC_STREAM_ERROR = "The reply could not be generated.";

/**
 * `error` events (already user-facing) and HttpErrors keep their message and
 * code. Anything else (database driver errors, bugs) is logged and replaced by
 * a generic message so internals never reach the client.
 */
function failurePayload(error: unknown) {
  if (error instanceof StreamFailure) {
    return { message: error.message, code: error.code, id: error.id };
  }
  if (error instanceof HttpError) {
    return { message: error.message, code: error.code };
  }
  console.error("Reply stream failed:", error);
  return { message: GENERIC_STREAM_ERROR };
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

  // Skips unknown events (a pull must enqueue or close); undefined at the end.
  const nextSnapshot = async (): Promise<Snapshot | undefined> => {
    for (;;) {
      const next = await iterator.next();
      if (next.done || closed) {
        return undefined;
      }
      const reduced = reduce(snapshot, next.value);
      if (reduced) {
        return reduced;
      }
    }
  };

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
        const next = await nextSnapshot();
        if (closed) {
          return;
        }
        if (!next) {
          if (snapshot) {
            controller.enqueue(frame("done", { ...snapshot, status: "done" }));
          }
          close();
          return;
        }
        snapshot = next;
        controller.enqueue(frame("update", snapshot));
      } catch (error) {
        if (closed) {
          return;
        }
        controller.enqueue(frame("error", failurePayload(error)));
        close();
        // Nothing is read after an error frame: close the source so its
        // `finally` runs (a generator suspended at an `error` yield).
        Promise.resolve(iterator.return?.()).catch(noop);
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
