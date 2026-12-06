import { authorizeChatRoute } from "@/server/chats/route-auth";
import { notAvailable } from "@/server/http/not-available";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/resume">;

// Disabled in HPT.
export const POST = handleRoute(
  "Resume chat error",
  "Failed to resume the generation",
  async (request: Request, { params }: Context) => {
    await authorizeChatRoute(request, params);
    return notAvailable();
  },
);
