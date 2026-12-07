import { listUserChats } from "@/server/chats/list-user-chats";
import { assertWithinChatRateLimit } from "@/server/chats/rate-limit";
import { authorizeUserRoute } from "@/server/chats/route-auth";
import { createChatBodySchema, projectIdSchema } from "@/server/chats/schemas";
import { createChat, deleteChat } from "@/server/db/queries/hpt-store";
import {
  assertProjectOwner,
  copyLatestFiles,
} from "@/server/db/queries/projects-store";
import {
  assertMessageFits,
  assertModelAvailable,
  streamReply,
} from "@/server/hpt/reply-stream";
import { HttpError } from "@/server/http/errors";
import {
  parseJsonBody,
  parseParam,
  requireUserId,
} from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

// Local models are slow: a reply may stream for minutes.
export const maxDuration = 300;

export const GET = handleRoute(
  "Chats list error",
  "Failed to fetch chats",
  async () => {
    let userId: string;
    try {
      userId = await requireUserId();
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        return Response.json({ chats: [] });
      }
      throw error;
    }
    return Response.json({ chats: await listUserChats(userId) });
  },
);

// `attachments` are accepted but ignored: the local
// model is text-only and configured on the server.
export const POST = handleRoute(
  "Create chat error",
  "Failed to start the chat",
  async (request: Request) => {
    const { userId } = await authorizeUserRoute(request);
    const { message } = await parseJsonBody(request, createChatBodySchema);
    assertMessageFits(message);
    await assertWithinChatRateLimit(userId);
    // Before creating anything: a down model must not leave an empty chat.
    await assertModelAvailable();

    const requested = new URL(request.url).searchParams.get("projectId");
    const projectId = requested
      ? parseParam(requested, projectIdSchema)
      : undefined;
    if (projectId) {
      await assertProjectOwner(projectId, userId);
    }

    const chat = await createChat(userId, undefined, projectId);
    if (projectId) {
      // The chat starts from the project's newest code, in a copy of its own.
      await copyLatestFiles(projectId, chat.id).catch(async (error) => {
        await deleteChat(chat.id);
        throw error;
      });
    }
    return streamReply(
      { chatId: chat.id, message, newChat: true },
      request.signal,
    );
  },
);
