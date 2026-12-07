import type { Files, Message, MessageListResponse } from "@v0-sdk/react";
import { requestJson } from "@/lib/http-client";

const chatPath = (chatId: string) => `/api/chats/${encodeURIComponent(chatId)}`;

export const chatUrls = {
  create: "/api/chats",
  list: "/api/chats",
  chat: chatPath,
  messages: (chatId: string) => `${chatPath(chatId)}/messages`,
  resume: (chatId: string) => `${chatPath(chatId)}/resume`,
  stop: (chatId: string, messageId: string) =>
    `${chatPath(chatId)}/messages/${encodeURIComponent(messageId)}/stop`,
  files: (chatId: string) => `${chatPath(chatId)}/files`,
  previewUrl: (chatId: string) => `${chatPath(chatId)}/preview-url`,
} as const;

export const USER_CHATS_CACHE_KEY = chatUrls.list;

export function fetchMessagesPage(
  chatId: string,
  { limit = 50, cursor }: { limit?: number; cursor?: string | null } = {},
): Promise<MessageListResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) {
    params.set("cursor", cursor);
  }
  return requestJson<MessageListResponse>(
    `${chatUrls.messages(chatId)}?${params}`,
    {},
    "Failed to load messages",
  );
}

export async function stopMessage(
  chatId: string,
  messageId: string,
): Promise<void> {
  await requestJson(
    chatUrls.stop(chatId, messageId),
    { method: "POST" },
    "Failed to stop the generation",
  );
}

export function fetchFiles(chatId: string): Promise<Files> {
  return requestJson<Files>(chatUrls.files(chatId), {}, "Failed to load code");
}

export function updateFiles(
  chatId: string,
  files: { path: string; content: string | null }[],
): Promise<{ messages: Message[] }> {
  return requestJson(
    chatUrls.files(chatId),
    { method: "PATCH", json: { files } },
    "Failed to save your changes",
  );
}
