import "server-only";

import {
  assertSameOrigin,
  parseParam,
  requireUserId,
} from "@/server/http/request";
import { assertChatOwner } from "./ownership";
import { chatIdSchema } from "./schemas";

export interface AuthorizedChatRoute {
  userId: string;
  chatId: string;
}

export async function authorizeChatRoute(
  request: Request,
  params: Promise<{ chatId: string }>,
): Promise<AuthorizedChatRoute> {
  assertSameOrigin(request);
  const userId = await requireUserId();
  const chatId = parseParam((await params).chatId, chatIdSchema);

  await assertChatOwner(chatId, userId);

  return { userId, chatId };
}

export async function authorizeUserRoute(
  request: Request,
): Promise<{ userId: string }> {
  assertSameOrigin(request);
  return { userId: await requireUserId() };
}
