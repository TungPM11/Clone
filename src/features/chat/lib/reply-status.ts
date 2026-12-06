/** The fields of a UI message this module reads. */
interface ReplyLike {
  role: string;
  metadata?: unknown;
  parts: readonly { type: string; text?: unknown }[];
}

/**
 * "Stopped" / "Failed" for an assistant reply whose persisted finish state is
 * stopped / error (`finishReason` "other" / "error", see `hpt-store.ts`).
 */
export function replyMarker(message: ReplyLike): "Stopped" | "Failed" | null {
  if (message.role !== "assistant") {
    return null;
  }
  const reason = (message.metadata as { finishReason?: unknown } | undefined)
    ?.finishReason;
  if (reason === "other") {
    return "Stopped";
  }
  return reason === "error" ? "Failed" : null;
}

/** An assistant reply with no text and no other parts (renders as nothing). */
export function isEmptyReply(message: ReplyLike): boolean {
  return (
    message.role === "assistant" &&
    message.parts.every(
      (part) =>
        part.type === "text" &&
        (typeof part.text !== "string" || part.text.trim() === ""),
    )
  );
}
