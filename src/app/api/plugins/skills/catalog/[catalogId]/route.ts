import { countSkills, listSkills } from "@/server/db/queries/plugins-store";
import { HttpError } from "@/server/http/errors";
import { assertSameOrigin, requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { getCatalogEntry } from "@/server/plugins/catalog";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import {
  fetchCatalogSkill,
  SkillFetchError,
} from "@/server/plugins/skill-fetch";
import {
  insertSkillWithFreeSlug,
  MAX_SKILL_CONTENT_BYTES,
  MAX_SKILLS,
  parseSkillCatalogId,
  parseSkillMarkdown,
  SkillFormatError,
  tooManySkillsError,
  toPublicSkill,
  utf8ByteLength,
} from "@/server/plugins/skills";

type Context = RouteContext<"/api/plugins/skills/catalog/[catalogId]">;

/**
 * Connects a catalog skill: downloads its SKILL.md from GitHub and stores
 * the text in full. Nothing is stored when the download or the parse fails.
 */
export const POST = handleRoute(
  "Connect catalog skill error",
  "Failed to connect the skill",
  async (request: Request, { params }: Context) => {
    assertSameOrigin(request);
    const userId = await requireUserId();
    assertWithinPluginWriteLimit(userId);
    const catalogId = parseSkillCatalogId((await params).catalogId);

    const entry = getCatalogEntry("skill", catalogId);
    if (!entry) {
      throw new HttpError(404, "Skill not found");
    }
    // Checked before the download. Soft under concurrency (no unique
    // constraint on catalog_id): two simultaneous connects may both pass.
    const existing = await listSkills(userId);
    if (
      existing.some((s) => s.source === "catalog" && s.catalogId === catalogId)
    ) {
      throw new HttpError(409, "Already connected");
    }
    if (existing.length >= MAX_SKILLS) {
      throw tooManySkillsError();
    }

    const text = await fetchCatalogSkill(entry);
    if (utf8ByteLength(text) > MAX_SKILL_CONTENT_BYTES) {
      throw new SkillFetchError(
        "The skill file on GitHub is larger than 100 KB",
      );
    }
    let parsed: ReturnType<typeof parseSkillMarkdown>;
    try {
      parsed = parseSkillMarkdown(text);
    } catch (error) {
      if (error instanceof SkillFormatError) {
        throw new SkillFetchError(
          "The skill file on GitHub is not a usable skill",
        );
      }
      throw error;
    }

    // Re-checked after the download (soft quota, see POST /api/plugins/skills).
    if ((await countSkills(userId)) >= MAX_SKILLS) {
      throw tooManySkillsError();
    }
    const row = await insertSkillWithFreeSlug(userId, {
      name: parsed.name,
      description: parsed.description,
      content: text,
      source: "catalog",
      catalogId,
    });
    return Response.json({ skill: toPublicSkill(row) });
  },
);
