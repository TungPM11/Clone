import "server-only";

import {
  listStreamingReplies,
  stopStreamingReply,
} from "@/server/db/queries/hpt-store";
import { isGenerating } from "./generation-registry";

/**
 * Marks replies left `streaming` by a server restart (or crash) as `stopped`:
 * a reply is orphaned when its chat has no generation running in this
 * process. Generations only run in-process, so after a restart every
 * `streaming` row is an orphan. Returns how many replies were stopped.
 */
export async function sweepStaleMessages(): Promise<number> {
  let stopped = 0;
  for (const reply of await listStreamingReplies()) {
    if (!isGenerating(reply.chatId) && (await stopStreamingReply(reply.id))) {
      stopped += 1;
    }
  }
  return stopped;
}

const globalForSweep = globalThis as typeof globalThis & {
  __hptStaleSweep?: Promise<void>;
};

/**
 * Runs `sweepStaleMessages` once per process (lazily, from the generation and
 * message routes). Never throws: a failure is logged and retried next call.
 */
export function sweepStaleMessagesOnce(
  sweep: () => Promise<unknown> = sweepStaleMessages,
): Promise<void> {
  globalForSweep.__hptStaleSweep ??= sweep().then(
    (count) => {
      if (typeof count === "number" && count > 0) {
        console.info(`Marked ${count} interrupted replies as stopped.`);
      }
    },
    (error: unknown) => {
      console.error("Could not sweep interrupted replies:", error);
      globalForSweep.__hptStaleSweep = undefined;
    },
  );
  return globalForSweep.__hptStaleSweep;
}

export function resetStaleMessageSweepForTests(): void {
  globalForSweep.__hptStaleSweep = undefined;
}
