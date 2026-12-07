import { countSkills } from "@/server/db/queries/plugins-store";
import { badRequestError } from "@/server/http/errors";
import { assertSameOrigin, requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import {
  BodyTooLargeError,
  readCappedRequestBody,
} from "@/server/plugins/capped-read";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import {
  extractSkillFromZip,
  MAX_ZIP_BYTES,
  SkillZipError,
} from "@/server/plugins/skill-zip";
import {
  insertSkillWithFreeSlug,
  MAX_SKILLS,
  parseSkillMarkdown,
  tooManySkillsError,
  toPublicSkill,
} from "@/server/plugins/skills";

/** Room for the multipart boundaries and part headers around the file. */
const MAX_REQUEST_BYTES = MAX_ZIP_BYTES + 64 * 1024;

const fileTooLarge = () =>
  new SkillZipError("The ZIP file is larger than 1 MB", 413);

/**
 * Reads the upload: the request is capped (Content-Length first, then a
 * streamed read) before the multipart body is parsed, so an oversized
 * upload is never buffered whole. Exactly one field, `file`, holding a file.
 */
async function readUploadedFile(request: Request): Promise<File> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    throw badRequestError("Upload the ZIP as multipart/form-data");
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readCappedRequestBody(request, MAX_REQUEST_BYTES);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      throw fileTooLarge();
    }
    throw badRequestError("Could not read the upload");
  }
  let form: FormData;
  try {
    form = await new Response(bytes, {
      headers: { "content-type": contentType },
    }).formData();
  } catch {
    throw badRequestError("Could not read the upload");
  }
  const fields = [...form.entries()];
  const [only] = fields;
  if (
    fields.length !== 1 ||
    !only ||
    only[0] !== "file" ||
    !(only[1] instanceof File)
  ) {
    throw badRequestError("Send exactly one file in the `file` field");
  }
  return only[1];
}

/** Imports a skill from an uploaded ZIP holding one SKILL.md. */
export const POST = handleRoute(
  "Import skill error",
  "Failed to import the skill",
  async (request: Request) => {
    assertSameOrigin(request);
    const userId = await requireUserId();
    assertWithinPluginWriteLimit(userId);

    const file = await readUploadedFile(request);
    // The `.zip` extension is not checked: the content decides.
    if (file.size > MAX_ZIP_BYTES) {
      throw fileTooLarge();
    }
    const { text } = extractSkillFromZip(
      new Uint8Array(await file.arrayBuffer()),
    );
    const { name, description } = parseSkillMarkdown(text);

    // Soft quota: see POST /api/plugins/skills.
    if ((await countSkills(userId)) >= MAX_SKILLS) {
      throw tooManySkillsError();
    }
    const row = await insertSkillWithFreeSlug(userId, {
      name,
      description,
      content: text,
      source: "zip",
      catalogId: null,
    });
    return Response.json({ skill: toPublicSkill(row) });
  },
);
