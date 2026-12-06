import "server-only";

import { HttpError } from "@/server/http/errors";
import { GENERIC_STREAM_ERROR, type HptStreamEvent } from "./stream-encoder";

/** How long a finished run stays replayable for late subscribers. */
export const RUN_RETENTION_MS = 60_000;
/** Buffer cap per run (see `push`). */
export const MAX_RUN_EVENTS = 50_000;

type Timer = { unref?: () => unknown };

const noop = () => undefined;

export const FELL_BEHIND_ERROR =
  "This view fell too far behind the reply. Reload the chat to see it.";

export interface GenerationHubOptions {
  retentionMs?: number;
  maxEvents?: number;
  setTimer?: (fn: () => void, ms: number) => Timer;
  clearTimer?: (timer: Timer) => void;
}

interface Run {
  /** Buffered events; `events[0]` has the absolute index `base`. */
  events: HptStreamEvent[];
  base: number;
  done: boolean;
  /** What subscribers throw after the last event when the pump failed. */
  failure?: Error;
  waiters: Set<() => void>;
  capped: boolean;
  timer?: Timer;
  forgotten: boolean;
}

/**
 * Runs a generation detached from any HTTP request and lets any number of
 * subscribers follow it. One run per chat (the generation registry already
 * allows one generation per chat). A run buffers every raw event in order;
 * each subscriber replays the buffer from the start through its own cursor
 * and then follows live events, so a slow or abandoned subscriber never
 * blocks the pump or the others.
 *
 * Buffer cap: past `maxEvents`, the oldest half of the buffer is dropped (once
 * logged). The dropped start (the `chat` snapshot, the first deltas) cannot be
 * replayed, and the stream encoder cannot reduce deltas without it, so the run
 * stops being resumable: `subscribe`/`subscribeActive` return null (the resume
 * route answers 204 and the client shows the persisted messages). A subscriber
 * whose cursor falls into the dropped part gets an `HttpError` asking to
 * reload instead of a gap. Subscribers that keep up see every event; the
 * persisted message is complete either way.
 */
export function createGenerationHub(options: GenerationHubOptions = {}) {
  const retentionMs = options.retentionMs ?? RUN_RETENTION_MS;
  const maxEvents = options.maxEvents ?? MAX_RUN_EVENTS;
  const setTimer =
    options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ??
    ((timer: Timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const runs = new Map<string, Run>();

  const wakeAll = (run: Run) => {
    const waiters = [...run.waiters];
    run.waiters.clear();
    for (const wake of waiters) {
      wake();
    }
  };

  function push(run: Run, event: HptStreamEvent): void {
    run.events.push(event);
    if (run.events.length > maxEvents) {
      const dropped = run.events.length - Math.floor(maxEvents / 2);
      run.events.splice(0, dropped);
      run.base += dropped;
      if (!run.capped) {
        run.capped = true;
        console.warn(
          `Generation buffer over ${maxEvents} events: this reply can no longer be resumed.`,
        );
      }
    }
    wakeAll(run);
  }

  function finish(chatId: string, run: Run): void {
    run.done = true;
    wakeAll(run);
    if (run.forgotten) {
      return;
    }
    run.timer = setTimer(() => {
      run.timer = undefined;
      if (runs.get(chatId) === run) {
        runs.delete(chatId);
      }
    }, retentionMs);
    run.timer.unref?.();
  }

  function drop(chatId: string, run: Run): void {
    run.forgotten = true;
    if (run.timer) {
      clearTimer(run.timer);
      run.timer = undefined;
    }
    if (runs.get(chatId) === run) {
      runs.delete(chatId);
    }
  }

  async function pump(
    chatId: string,
    run: Run,
    source: AsyncIterator<HptStreamEvent>,
  ): Promise<void> {
    try {
      for (;;) {
        const next = await source.next();
        if (next.done) {
          break;
        }
        push(run, next.value);
      }
    } catch (error) {
      // generateReply has already persisted the outcome; only subscribers
      // still need to hear about it. Never rethrow: nobody awaits the pump.
      console.error("Generation failed:", error);
      run.failure =
        error instanceof HttpError
          ? error
          : new HttpError(500, GENERIC_STREAM_ERROR);
    } finally {
      finish(chatId, run);
    }
  }

  function follow(run: Run): AsyncIterableIterator<HptStreamEvent> {
    let cursor = run.base;
    let closed = false;
    let wake: (() => void) | undefined;
    const done = (): IteratorResult<HptStreamEvent> => ({
      done: true,
      value: undefined,
    });
    /** The next result if one is ready; undefined means wait for the pump. */
    const take = (): IteratorResult<HptStreamEvent> | undefined => {
      if (closed) {
        return done();
      }
      if (cursor < run.base) {
        closed = true;
        throw new HttpError(500, FELL_BEHIND_ERROR);
      }
      const event = run.events[cursor - run.base];
      if (event) {
        cursor += 1;
        return { done: false, value: event };
      }
      if (!run.done) {
        return undefined;
      }
      closed = true;
      if (run.failure) {
        throw run.failure;
      }
      return done();
    };
    const iterator: AsyncIterableIterator<HptStreamEvent> = {
      [Symbol.asyncIterator]: () => iterator,
      async next() {
        for (;;) {
          const result = take();
          if (result) {
            return result;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
            run.waiters.add(resolve);
          });
          wake = undefined;
        }
      },
      async return() {
        // Detaches this subscriber only; the run goes on.
        closed = true;
        if (wake) {
          run.waiters.delete(wake);
          wake();
        }
        return done();
      },
    };
    return iterator;
  }

  return {
    /**
     * Pulls the first event (so start errors such as 409/404 throw here, for
     * the route to answer with a real HTTP status), then pumps the rest in
     * the background regardless of subscribers. Returns a subscription.
     */
    async start(
      chatId: string,
      source: AsyncIterator<HptStreamEvent>,
    ): Promise<AsyncIterableIterator<HptStreamEvent>> {
      const first = await source.next();
      const previous = runs.get(chatId);
      if (previous) {
        drop(chatId, previous);
      }
      const run: Run = {
        events: [],
        base: 0,
        done: false,
        waiters: new Set(),
        capped: false,
        forgotten: false,
      };
      runs.set(chatId, run);
      if (first.done) {
        finish(chatId, run);
      } else {
        push(run, first.value);
        // Detached on purpose; pump never rejects (it catches and logs).
        pump(chatId, run, source).catch(noop);
      }
      return follow(run);
    },

    /**
     * Replays the chat's run, running or retained after it finished; null if
     * there is none or it was capped. Only tests and diagnostics use it: the
     * resume route uses `subscribeActive` (a finished reply is read from the
     * database instead).
     */
    subscribe(chatId: string): AsyncIterableIterator<HptStreamEvent> | null {
      const run = runs.get(chatId);
      return run && !run.capped ? follow(run) : null;
    },

    /** Like `subscribe`, but null once the run has finished. */
    subscribeActive(
      chatId: string,
    ): AsyncIterableIterator<HptStreamEvent> | null {
      const run = runs.get(chatId);
      return run && !run.done && !run.capped ? follow(run) : null;
    },

    /** Drops the chat's run (e.g. the chat was deleted); subscribers keep it. */
    forget(chatId: string): void {
      const run = runs.get(chatId);
      if (run) {
        drop(chatId, run);
      }
    },

    has(chatId: string): boolean {
      return runs.has(chatId);
    },
  };
}

export type GenerationHub = ReturnType<typeof createGenerationHub>;

// One hub per server process; survives dev-mode module reloads (otherwise a
// reload would lose the running replies and resume would answer 204).
const globalForHub = globalThis as typeof globalThis & {
  __hptGenerationHub?: GenerationHub;
};
globalForHub.__hptGenerationHub ??= createGenerationHub();

export const generationHub: GenerationHub = globalForHub.__hptGenerationHub;
