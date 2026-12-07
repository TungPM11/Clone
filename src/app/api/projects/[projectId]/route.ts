import { authorizeUserRoute } from "@/server/chats/route-auth";
import { projectBodySchema, projectIdSchema } from "@/server/chats/schemas";
import {
  assertProjectOwner,
  renameProject,
} from "@/server/db/queries/projects-store";
import { parseJsonBody, parseParam } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/projects/[projectId]">;

export const PATCH = handleRoute(
  "Rename project error",
  "Failed to rename the project",
  async (request: Request, { params }: Context) => {
    const { userId } = await authorizeUserRoute(request);
    const projectId = parseParam((await params).projectId, projectIdSchema);
    await assertProjectOwner(projectId, userId);
    const { name } = await parseJsonBody(request, projectBodySchema);
    return Response.json(await renameProject(projectId, name));
  },
);
