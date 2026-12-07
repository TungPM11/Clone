import type { Chat } from "@v0-sdk/react";

export type ChatSummary = Pick<Chat, "id" | "title" | "privacy"> & {
  createdAt: string | Date;
  updatedAt?: string | Date | undefined;
  /** Carries `projectId` when the chat belongs to a project. */
  metadata?: Chat["metadata"] | undefined;
};

export type ChatPrivacy = Chat["privacy"];

export interface ChatsResponse {
  chats: ChatSummary[];
}
