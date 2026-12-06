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

// One in-flight generation per chat, per server process.
const active = new Map<string, Entry>();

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

/** True while the chat's generation slot is held. */
export function isGenerating(chatId: string): boolean {
  return active.has(chatId);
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
