import { countSkills, listSkills } from "@/server/db/queries/plugins-store";
import { badRequestError, HttpError } from "@/server/http/errors";
import { assertSameOrigin, requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import {
  BodyTooLargeError,
  readCappedRequestBody,
} from "@/server/plugins/capped-read";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import {
  createSkillBodySchema,
  insertSkillWithFreeSlug,
  MAX_SKILLS,
  tooManySkillsError,
  toPublicSkill,
} from "@/server/plugins/skills";

/**
 * JSON-escaped content can take up to 6 bytes per character (`\uXXXX`), so
 * a valid 100 KB skill fits well under 1 MiB of request body.
 */
const MAX_CREATE_BODY_BYTES = 1_048_576;

/** The caller's skills, without their content. */
export const GET = handleRoute(
  "List skills error",
  "Failed to load skills",
  async (_request: Request) => {
    const userId = await requireUserId();
    const rows = await listSkills(userId);
    return Response.json(
      { skills: rows.map(toPublicSkill) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
);

/** Creates a custom skill from the "Create a skill" form. */
export const POST = handleRoute(
  "Create skill error",
  "Failed to create the skill",
  async (request: Request) => {
    assertSameOrigin(request);
    const userId = await requireUserId();
    assertWithinPluginWriteLimit(userId);

    let raw: unknown = null;
    try {
      const bytes = await readCappedRequestBody(request, MAX_CREATE_BODY_BYTES);
      raw = JSON.parse(Buffer.from(bytes).toString("utf8"));
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        throw new HttpError(413, "The skill content must be at most 100 KB");
      }
      raw = null;
    }
    const parsed = createSkillBodySchema.safeParse(raw);
    if (!parsed.success) {
      throw badRequestError(
        parsed.error.issues[0]?.message ?? "Invalid request body",
      );
    }
    const body = parsed.data;

    // Soft quota: the count and the insert are separate statements, so
    // simultaneous requests can exceed 50 by a few; no extra locking.
    if ((await countSkills(userId)) >= MAX_SKILLS) {
      throw tooManySkillsError();
    }
    const row = await insertSkillWithFreeSlug(userId, {
      name: body.name,
      description: body.description,
      content: body.content,
      source: "custom",
      catalogId: null,
    });
    return Response.json({ skill: toPublicSkill(row) });
  },
);
