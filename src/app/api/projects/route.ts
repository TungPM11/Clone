import { authorizeUserRoute } from "@/server/chats/route-auth";
import { projectBodySchema } from "@/server/chats/schemas";
import {
  createProject,
  listProjects,
} from "@/server/db/queries/projects-store";
import { HttpError } from "@/server/http/errors";
import { parseJsonBody, requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

// shortcut: a flat cap, no rate limit; revisit if accounts become public.
const MAX_PROJECTS = 100;

export const GET = handleRoute(
  "Projects list error",
  "Failed to fetch projects",
  async () =>
    Response.json({ projects: await listProjects(await requireUserId()) }),
);

export const POST = handleRoute(
  "Create project error",
  "Failed to create the project",
  async (request: Request) => {
    const { userId } = await authorizeUserRoute(request);
    const { name } = await parseJsonBody(request, projectBodySchema);
    if ((await listProjects(userId)).length >= MAX_PROJECTS) {
      throw new HttpError(409, "You have reached the project limit");
    }
    return Response.json(await createProject(userId, name));
  },
);
