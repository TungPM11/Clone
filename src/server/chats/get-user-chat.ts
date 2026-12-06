import "server-only";

import type { Chat, Message } from "v0";
import { getChat, listMessages, toChat } from "@/server/db/queries/hpt-store";
import { HttpError } from "@/server/http/errors";
import { assertChatOwner } from "./ownership";

export const INITIAL_MESSAGE_LIMIT = 50;

export interface UserChatWithMessages {
  chat: Chat;
  messages: Message[];
  cursor: string | null;
}

export async function getUserChat(
  chatId: string,
  userId: string,
): Promise<UserChatWithMessages> {
  await assertChatOwner(chatId, userId);

  const [row, { messages, cursor }] = await Promise.all([
    getChat(chatId),
    listMessages(chatId, { limit: INITIAL_MESSAGE_LIMIT }),
  ]);
  if (!row) {
    throw new HttpError(404, "Chat not found");
  }

  return { chat: toChat(row), messages, cursor };
}
