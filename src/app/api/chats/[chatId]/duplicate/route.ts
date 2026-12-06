import { authorizeChatRoute } from "@/server/chats/route-auth";
import { notAvailable } from "@/server/http/not-available";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/duplicate">;

// Disabled in HPT.
export const POST = handleRoute(
  "Duplicate chat error",
  "Failed to duplicate the chat",
  async (request: Request, { params }: Context) => {
    await authorizeChatRoute(request, params);
    return notAvailable();
  },
);
