import "server-only";

import type { Chat } from "v0";
import { listChatsByUser } from "@/server/db/queries/hpt-store";

export type UserChat = Chat;

export function listUserChats(userId: string): Promise<UserChat[]> {
  return listChatsByUser(userId);
}
