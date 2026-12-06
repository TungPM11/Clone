import "server-only";

import { encodeEventStream, type HptStreamEvent } from "./stream-encoder";

const noop = () => undefined;

/**
 * An iterator that yields `first` (already pulled), then the rest of
 * `source`. `return()` always reaches `source`, even before the first `next()`,
 * so a generator suspended at its first yield still runs its `finally`.
 */
function replayFirst(
  first: IteratorResult<HptStreamEvent>,
  source: AsyncGenerator<HptStreamEvent>,
): AsyncIterableIterator<HptStreamEvent> {
  let pending: IteratorResult<HptStreamEvent> | undefined = first;
  const iterator: AsyncIterableIterator<HptStreamEvent> = {
    [Symbol.asyncIterator]: () => iterator,
    next() {
      if (pending) {
        const result = pending;
        pending = undefined;
        return Promise.resolve(result);
      }
      return source.next();
    },
    return(value?: unknown) {
      pending = undefined;
      return source.return(value);
    },
  };
  return iterator;
}

/**
 * Pulls the first event before answering, so errors a generation raises when
 * it starts (409 busy, 404 chat gone, a database error) become real HTTP
 * errors through `handleRoute` instead of a 200 stream with an error frame.
 * Later failures still arrive as `error` frames.
 */
export async function startEventStream(
  source: AsyncGenerator<HptStreamEvent>,
  signal?: AbortSignal,
): Promise<Response> {
  const first = await source.next();
  try {
    return encodeEventStream(replayFirst(first, source), signal);
  } catch (error) {
    await source.return(undefined).catch(noop);
    throw error;
  }
}
