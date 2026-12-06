import "server-only";

import { HttpError } from "@/server/http/errors";

// Sliding-window limit on plugin writes (connections, connectors, and later
// env variables and skills): at most PLUGIN_WRITE_LIMIT accepted writes per
// user within the last PLUGIN_WRITE_WINDOW_MS. In-memory, per server process:
// a guard against runaway clients and token-validation abuse, not a quota.

export const PLUGIN_WRITE_LIMIT = 60;
export const PLUGIN_WRITE_WINDOW_MS = 60_000;
const MAX_TRACKED_USERS = 10_000;

const writes = new Map<string, number[]>();

function prune(now: number): void {
  for (const [userId, times] of writes) {
    const recent = times.filter((t) => now - t < PLUGIN_WRITE_WINDOW_MS);
    if (recent.length === 0) {
      writes.delete(userId);
    } else {
      writes.set(userId, recent);
    }
  }
}

/** Throws 429 when the user already made PLUGIN_WRITE_LIMIT writes this minute. */
export function assertWithinPluginWriteLimit(
  userId: string,
  now: number = Date.now(),
): void {
  if (!writes.has(userId) && writes.size >= MAX_TRACKED_USERS) {
    prune(now);
  }
  const recent = (writes.get(userId) ?? []).filter(
    (t) => now - t < PLUGIN_WRITE_WINDOW_MS,
  );
  if (recent.length >= PLUGIN_WRITE_LIMIT) {
    writes.set(userId, recent);
    throw new HttpError(
      429,
      "Too many changes in a short time. Please wait a minute and try again.",
    );
  }
  recent.push(now);
  writes.set(userId, recent);
}

export function resetPluginWriteLimitForTests(): void {
  writes.clear();
}
