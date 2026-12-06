import "server-only";

import { HttpError } from "@/server/http/errors";
import { GENERIC_STREAM_ERROR, type HptStreamEvent } from "./stream-encoder";

/** How long a finished run stays replayable for late subscribers. */
export const RUN_RETENTION_MS = 60_000;
/** Buffer cap per run (see `push`). */
export const MAX_RUN_EVENTS = 50_000;

type Timer = { unref?: () => unknown };

const noop = () => undefined;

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
 * logged). A subscriber that fell behind or attaches later then continues from
 * the oldest kept event: it misses the start (including the `chat` snapshot),
 * so its reduced parts are incomplete; the persisted message stays complete.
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
          `Generation buffer over ${maxEvents} events: late subscribers miss the start.`,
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
      cursor = Math.max(cursor, run.base);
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

    /** Replays the chat's run (running or retained); null if there is none. */
    subscribe(chatId: string): AsyncIterableIterator<HptStreamEvent> | null {
      const run = runs.get(chatId);
      return run ? follow(run) : null;
    },

    /** Like `subscribe`, but null once the run has finished. */
    subscribeActive(
      chatId: string,
    ): AsyncIterableIterator<HptStreamEvent> | null {
      const run = runs.get(chatId);
      return run && !run.done ? follow(run) : null;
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

export const generationHub: GenerationHub = createGenerationHub();
