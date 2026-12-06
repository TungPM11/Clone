import { authorizeChatRoute } from "@/server/chats/route-auth";
import { notAvailable } from "@/server/http/not-available";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/project">;

// Disabled in HPT.
export const POST = handleRoute(
  "Create project error",
  "Failed to create the Vercel project",
  async (request: Request, { params }: Context) => {
    await authorizeChatRoute(request, params);
    return notAvailable();
  },
);
