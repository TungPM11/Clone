import "server-only";

import { HttpError } from "@/server/http/errors";

export interface GenerationHandle {
  /** Aborted by `abort()` or `stopGeneration`; pass it to the model call. */
  readonly signal: AbortSignal;
  /** Associates the assistant message so `stopGeneration` can find it. */
  setMessageId(messageId: string): void;
  /** Frees the chat for a new generation. Idempotent. */
  release(): void;
  abort(): void;
}

interface Entry {
  controller: AbortController;
  messageId?: string;
}

// One in-flight generation per chat, per server process. Kept on globalThis
// so a dev-mode module reload does not forget the generations still running.
const globalForRegistry = globalThis as typeof globalThis & {
  __hptGenerations?: Map<string, Entry>;
};
globalForRegistry.__hptGenerations ??= new Map<string, Entry>();
const active = globalForRegistry.__hptGenerations;

/** True while a generation (or a files PATCH) holds the chat. */
export function isGenerating(chatId: string): boolean {
  return active.has(chatId);
}

export function acquireGeneration(chatId: string): GenerationHandle {
  if (active.has(chatId)) {
    throw new HttpError(
      409,
      "A reply is already being generated for this chat",
    );
  }
  const entry: Entry = { controller: new AbortController() };
  active.set(chatId, entry);
  return {
    signal: entry.controller.signal,
    setMessageId(messageId) {
      entry.messageId = messageId;
    },
    release() {
      // Only remove our own entry, never a later acquisition.
      if (active.get(chatId) === entry) {
        active.delete(chatId);
      }
    },
    abort() {
      entry.controller.abort();
    },
  };
}

/** Aborts the running generation of that message; false if none is running. */
export function stopGeneration(chatId: string, messageId: string): boolean {
  const entry = active.get(chatId);
  if (
    !entry ||
    entry.messageId !== messageId ||
    entry.controller.signal.aborted
  ) {
    return false;
  }
  entry.controller.abort();
  return true;
}

/** Aborts whatever generation is running for the chat (e.g. on delete). */
export function abortChatGeneration(chatId: string): boolean {
  const entry = active.get(chatId);
  if (!entry || entry.controller.signal.aborted) {
    return false;
  }
  entry.controller.abort();
  return true;
}
