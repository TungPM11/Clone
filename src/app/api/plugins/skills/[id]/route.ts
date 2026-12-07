import {
  deleteSkill,
  listSkills,
  setSkillEnabled,
} from "@/server/db/queries/plugins-store";
import { HttpError } from "@/server/http/errors";
import {
  assertSameOrigin,
  parseJsonBody,
  requireUserId,
} from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import {
  parseSkillId,
  patchSkillBodySchema,
  toPublicSkill,
} from "@/server/plugins/skills";

type Context = RouteContext<"/api/plugins/skills/[id]">;

async function authorizeWrite(request: Request, params: Context["params"]) {
  assertSameOrigin(request);
  const userId = await requireUserId();
  assertWithinPluginWriteLimit(userId);
  const id = parseSkillId((await params).id);
  return { userId, id };
}

const notFound = () => new HttpError(404, "Skill not found");

/** Turns one of the caller's skills on or off. */
export const PATCH = handleRoute(
  "Update skill error",
  "Failed to update the skill",
  async (request: Request, { params }: Context) => {
    const { userId, id } = await authorizeWrite(request, params);
    const body = await parseJsonBody(request, patchSkillBodySchema);
    if (!(await setSkillEnabled(userId, id, body.enabled))) {
      throw notFound();
    }
    const row = (await listSkills(userId)).find((s) => s.id === id);
    if (!row) {
      throw notFound();
    }
    return Response.json({ skill: toPublicSkill(row) });
  },
);

/** Removes the caller's skill; succeeds when there is none. */
export const DELETE = handleRoute(
  "Delete skill error",
  "Failed to delete the skill",
  async (request: Request, { params }: Context) => {
    const { userId, id } = await authorizeWrite(request, params);
    await deleteSkill(userId, id);
    return Response.json({ ok: true });
  },
);
