import type { Message } from "@v0-sdk/react";

/** A user message this recent may still have a reply being generated. */
export const RESUME_WINDOW_MS = 15 * 60 * 1000;
/**
 * A chat created this recently may still be starting its first reply (the
 * new-chat page redirects here as soon as it learns the chat id), so try a
 * resume even if its history looks empty. The resume route answers 204 when
 * nothing is running.
 */
export const NEW_CHAT_RESUME_WINDOW_MS = 2 * 60 * 1000;

type DateLike = Date | string;

const ageMs = (date: DateLike, now: number) => now - new Date(date).getTime();

/**
 * Whether the chat page should try to re-attach to a running reply on load.
 * `history` is newest first, as the messages API returns it.
 */
export function mayBeGenerating(
  history: readonly Pick<Message, "role" | "finishReason" | "createdAt">[],
  {
    chatCreatedAt,
    now = Date.now(),
  }: { chatCreatedAt?: DateLike; now?: number } = {},
): boolean {
  const newest = history[0];
  if (!newest) {
    return (
      chatCreatedAt !== undefined &&
      ageMs(chatCreatedAt, now) < NEW_CHAT_RESUME_WINDOW_MS
    );
  }
  if (newest.role === "assistant") {
    return newest.finishReason === null;
  }
  return ageMs(newest.createdAt, now) < RESUME_WINDOW_MS;
}
