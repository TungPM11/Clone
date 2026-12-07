import { authorizeChatRoute } from "@/server/chats/route-auth";
import { chatProjectBodySchema } from "@/server/chats/schemas";
import {
  assertProjectOwner,
  setChatProject,
} from "@/server/db/queries/projects-store";
import { notAvailable } from "@/server/http/not-available";
import { parseJsonBody } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/project">;

export const PUT = handleRoute(
  "Move chat error",
  "Failed to move the chat",
  async (request: Request, { params }: Context) => {
    const { userId, chatId } = await authorizeChatRoute(request, params);
    const { projectId } = await parseJsonBody(request, chatProjectBodySchema);
    if (projectId) {
      await assertProjectOwner(projectId, userId);
    }
    await setChatProject(chatId, projectId);
    return Response.json({ chatId, projectId });
  },
);

// Creating a Vercel project is disabled in HPT.
export const POST = handleRoute(
  "Create project error",
  "Failed to create the Vercel project",
  async (request: Request, { params }: Context) => {
    await authorizeChatRoute(request, params);
    return notAvailable();
  },
);
