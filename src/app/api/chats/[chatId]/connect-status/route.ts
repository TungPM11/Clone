import { authorizeChatRoute } from "@/server/chats/route-auth";
import { notAvailable } from "@/server/http/not-available";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/connect-status">;

// Disabled in HPT.
export const GET = handleRoute(
  "Connect status error",
  "Failed to check the connection",
  async (request: Request, { params }: Context) => {
    await authorizeChatRoute(request, params);
    return notAvailable();
  },
);
