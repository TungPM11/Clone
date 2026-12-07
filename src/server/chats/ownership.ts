import "server-only";

import { z } from "zod";
import { getChat } from "@/server/db/queries/hpt-store";
import { HttpError } from "@/server/http/errors";

const uuidSchema = z.uuid();

export const isChatUuid = (value: string) =>
  uuidSchema.safeParse(value).success;

/**
 * 404 when the chat does not exist (or the id is not a UUID: hpt chat ids are
 * UUIDs and Postgres would reject anything else), 403 for another user's chat.
 */
export async function assertChatOwner(
  chatId: string,
  userId: string,
): Promise<void> {
  if (!isChatUuid(chatId)) {
    throw new HttpError(404, "Chat not found");
  }

  const chat = await getChat(chatId);

  if (!chat) {
    throw new HttpError(404, "Chat not found");
  }

  if (chat.user_id !== userId) {
    throw new HttpError(403, "Forbidden");
  }
}
