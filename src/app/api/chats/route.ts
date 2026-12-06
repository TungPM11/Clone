import { listUserChats } from "@/server/chats/list-user-chats";
import { authorizeUserRoute } from "@/server/chats/route-auth";
import { HttpError } from "@/server/http/errors";
import { notAvailable } from "@/server/http/not-available";
import { requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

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

// Replaced by the local-model generation route in a later task.
export const POST = handleRoute(
  "Create chat error",
  "Failed to start the chat",
  async (request: Request) => {
    await authorizeUserRoute(request);
    return notAvailable();
  },
);
