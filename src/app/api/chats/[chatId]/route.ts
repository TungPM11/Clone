import { authorizeChatRoute } from "@/server/chats/route-auth";
import { updateChatBodySchema } from "@/server/chats/schemas";
import {
  deleteChat,
  getChat,
  renameChat,
  toChat,
} from "@/server/db/queries/hpt-store";
import { forgetChat } from "@/server/hpt/build-queue";
import { generationHub } from "@/server/hpt/generation-hub";
import { abortChatGeneration } from "@/server/hpt/generation-registry";
import { HttpError } from "@/server/http/errors";
import { parseJsonBody } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]">;

async function loadChat(chatId: string) {
  const row = await getChat(chatId);
  if (!row) {
    throw new HttpError(404, "Chat not found");
  }
  return toChat(row);
}

export const GET = handleRoute(
  "Get chat error",
  "Failed to load the chat",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    return Response.json(await loadChat(chatId));
  },
);

// Only the title is editable: every chat is private to its owner, so a
// `privacy` value is accepted (the UI may send it) but has no effect.
export const PATCH = handleRoute(
  "Update chat error",
  "Failed to update the chat",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    const { title } = await parseJsonBody(request, updateChatBodySchema);

    if (title !== undefined) {
      await renameChat(chatId, title);
    }
    return Response.json(await loadChat(chatId));
  },
);

export const DELETE = handleRoute(
  "Delete chat error",
  "Failed to delete the chat",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);

    abortChatGeneration(chatId);
    generationHub.forget(chatId);
    await deleteChat(chatId);
    await forgetChat(chatId);

    return Response.json({ chatId });
  },
);
