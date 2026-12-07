import "server-only";

import { z } from "zod";
import {
  MAX_SKILL_CONTENT_BYTES,
  MAX_SKILL_DESCRIPTION_LENGTH,
  MAX_SKILL_NAME_LENGTH,
  MAX_SKILLS,
  utf8ByteLength,
} from "@/lib/plugins/rules";
import {
  insertSkill,
  type SkillInput,
  type SkillRow,
  SkillSlugTakenError,
  type SkillSummary,
} from "@/server/db/queries/plugins-store";
import { badRequestError, HttpError } from "@/server/http/errors";

// Skills are user-supplied markdown. Content is untrusted: it is stored as
// text (the UI renders name, description and content as text, never as
// HTML), never logged, and error messages never quote it.

// The limits live in src/lib/plugins/rules.ts (shared with the client's
// pre-checks); re-exported here for the route handlers.
export {
  MAX_SKILL_CONTENT_BYTES,
  MAX_SKILL_DESCRIPTION_LENGTH,
  MAX_SKILL_NAME_LENGTH,
  MAX_SKILLS,
  utf8ByteLength,
};

const MAX_FALLBACK_DESCRIPTION_LENGTH = 300;
const MAX_SLUG_LENGTH = 80;
const MAX_SLUG_ATTEMPTS = 20;

/** The markdown cannot be used as a skill. The message never quotes it. */
export class SkillFormatError extends HttpError {
  constructor(message: string) {
    super(400, message);
    this.name = "SkillFormatError";
  }
}

/** What the API returns for a skill: never the content itself. */
export interface PublicSkill {
  id: string;
  slug: string;
  name: string;
  description: string;
  source: SkillSummary["source"];
  catalogId: string | null;
  enabled: boolean;
  contentChars: number;
  updatedAt: string;
}

const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/gu;

/** Removes control and format characters, collapses whitespace, trims. */
export function cleanText(value: string, max: number): string {
  return value
    .replace(/[\t\n\r]/g, " ")
    .replace(CONTROL_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * Returns a reason when the text is not acceptable skill text (empty, NUL,
 * lone surrogates), or null.
 */
export function skillTextProblem(text: string): string | null {
  if (text.includes("\0") || !text.isWellFormed()) {
    return "The skill is not valid UTF-8 text";
  }
  if (text.trim().length === 0) {
    return "The skill is empty";
  }
  return null;
}

function unquote(value: string): string {
  const v = value.trim();
  if (
    v.length >= 2 &&
    ((v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'")))
  ) {
    return v.slice(1, -1);
  }
  return v;
}

const BLOCK_MARKER = /^[>|][+-]?$/;
const TOP_LEVEL_KEY = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:(.*)$/;

/**
 * Joins the indented (or blank) lines after a `>`/`|` marker at index
 * `start`; returns the text and the index of the last line consumed.
 */
function readBlock(lines: string[], start: number): [string, number] {
  const parts: string[] = [];
  let i = start;
  for (; i + 1 < lines.length; i += 1) {
    const next = lines[i + 1] ?? "";
    if (next.trim() === "") {
      continue;
    }
    if (!/^\s/.test(next)) {
      break;
    }
    parts.push(next.trim());
  }
  return [parts.join(" "), i];
}

/** YAML-lite: only top-level `name:` and `description:` are read. */
function readFrontMatter(lines: string[]): {
  name?: string;
  description?: string;
} {
  const found: { name?: string; description?: string } = {};
  for (let i = 0; i < lines.length; i += 1) {
    const match = TOP_LEVEL_KEY.exec(lines[i] ?? "");
    const key = match?.[1];
    if (!(match && (key === "name" || key === "description"))) {
      continue;
    }
    const raw = (match[2] ?? "").trim();
    let value = unquote(raw);
    if (BLOCK_MARKER.test(raw)) {
      [value, i] = readBlock(lines, i);
    }
    found[key] ??= value;
  }
  return found;
}

/**
 * Longest heading line examined. Names are cut at 160 characters anyway;
 * the cap bounds the work per line whatever the input.
 */
const MAX_HEADING_SCAN = 1024;

const isBlank = (char: string | undefined) => char === " " || char === "\t";

/** Drops trailing `-` characters by index scanning (no regex backtracking). */
function trimTrailingDashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "-") {
    end -= 1;
  }
  return value.slice(0, end);
}

/**
 * The text of an ATX level-1 heading (`# Title`, optional closing `#`s),
 * or null. Linear string handling only: a regex with a lazy group followed
 * by optional whitespace runs backtracks quadratically on long lines.
 */
function headingText(line: string): string | null {
  if (line[0] !== "#" || !isBlank(line[1])) {
    return null;
  }
  let text = line.slice(1, MAX_HEADING_SCAN).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") {
    end -= 1;
  }
  // A closing sequence counts only when separated by a space or tab.
  if (end < text.length && (end === 0 || isBlank(text[end - 1]))) {
    text = text.slice(0, end).trimEnd();
  }
  return text || null;
}

function firstHeading(body: string): string | null {
  for (const line of body.split("\n")) {
    const text = headingText(line);
    if (text) {
      return text;
    }
  }
  return null;
}

function firstParagraph(body: string): string {
  for (const block of body.split(/\n[ \t]*\n/)) {
    const text = block.trim();
    if (text && !text.startsWith("#")) {
      return text;
    }
  }
  return "";
}

/**
 * Reads a SKILL.md: YAML-lite front matter (`name:`, `description:`, values
 * optionally quoted, a `>`/`|` block joined with spaces), falling back to
 * the first `# heading` as the name and the first paragraph as the
 * description. `body` is the text after the front matter (CRLF normalized
 * to LF, BOM removed).
 */
export function parseSkillMarkdown(text: string): {
  name: string;
  description: string;
  body: string;
} {
  const problem = skillTextProblem(text);
  if (problem) {
    throw new SkillFormatError(problem);
  }
  const normalized = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");

  let meta: { name?: string; description?: string } = {};
  let body = normalized;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
    if (end > 0) {
      meta = readFrontMatter(lines.slice(1, end));
      body = lines.slice(end + 1).join("\n");
    }
  }

  let name = cleanText(meta.name ?? "", MAX_SKILL_NAME_LENGTH);
  if (!name) {
    name = cleanText(firstHeading(body) ?? "", MAX_SKILL_NAME_LENGTH);
  }
  if (!name) {
    throw new SkillFormatError(
      "The skill has no name: add `name:` front matter or a `# Heading`",
    );
  }

  let description = cleanText(
    meta.description ?? "",
    MAX_SKILL_DESCRIPTION_LENGTH,
  );
  if (!description) {
    description = cleanText(
      firstParagraph(body),
      MAX_FALLBACK_DESCRIPTION_LENGTH,
    );
  }
  return { name, description, body };
}

/** Lowercase `[a-z0-9]` runs joined by `-`, at most 80 characters. */
export function slugify(name: string): string {
  const runs = name.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const slug = trimTrailingDashes(runs.join("-").slice(0, MAX_SLUG_LENGTH));
  return slug || "skill";
}

function slugCandidate(base: string, attempt: number): string {
  if (attempt === 1) {
    return base;
  }
  const suffix = `-${attempt}`;
  return `${trimTrailingDashes(base.slice(0, MAX_SLUG_LENGTH - suffix.length))}${suffix}`;
}

export function toPublicSkill(row: SkillSummary | SkillRow): PublicSkill {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    source: row.source,
    catalogId: row.catalogId,
    enabled: row.enabled,
    // Code points, like Postgres char_length in listSkills.
    contentChars:
      "contentChars" in row ? row.contentChars : Array.from(row.content).length,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Inserts a skill under a free slug: on a (user, slug) conflict it retries
 * with `-2`, `-3`... up to 20 attempts, then 409. Other database errors are
 * replaced by a plain message: the driver's text includes the content.
 */
export async function insertSkillWithFreeSlug(
  userId: string,
  input: Omit<SkillInput, "slug">,
): Promise<SkillRow> {
  const base = slugify(input.name);
  for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt += 1) {
    try {
      return await insertSkill(userId, {
        ...input,
        slug: slugCandidate(base, attempt),
      });
    } catch (error) {
      if (!(error instanceof SkillSlugTakenError)) {
        throw new Error("Failed to save the skill");
      }
    }
  }
  throw new HttpError(
    409,
    "Too many skills share this name; rename it and try again",
  );
}

export const tooManySkillsError = () =>
  new HttpError(409, `You can keep up to ${MAX_SKILLS} skills`);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseSkillId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw badRequestError("Invalid skill id");
  }
  return value.toLowerCase();
}

const CATALOG_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;

export function parseSkillCatalogId(value: unknown): string {
  if (typeof value !== "string" || !CATALOG_ID.test(value)) {
    throw badRequestError("Invalid catalog id");
  }
  return value;
}

function textField(field: string, max: number, required: boolean) {
  return z
    .string({ error: `${field} must be a string` })
    .max(max, `${field} must be at most ${max} characters`)
    .transform((v) => cleanText(v, max))
    .refine((v) => !required || v.length > 0, `${field} is required`);
}

export const createSkillBodySchema = z.strictObject({
  name: textField("name", MAX_SKILL_NAME_LENGTH, true),
  description: textField("description", MAX_SKILL_DESCRIPTION_LENGTH, false),
  content: z
    .string({ error: "content must be a string" })
    .min(1, "content is required")
    .max(MAX_SKILL_CONTENT_BYTES, "The skill content must be at most 100 KB")
    .superRefine((value, ctx) => {
      const problem = skillTextProblem(value);
      if (problem) {
        ctx.addIssue({ code: "custom", message: problem });
      } else if (utf8ByteLength(value) > MAX_SKILL_CONTENT_BYTES) {
        ctx.addIssue({
          code: "custom",
          message: "The skill content must be at most 100 KB",
        });
      }
    }),
});

export const patchSkillBodySchema = z.strictObject({
  enabled: z.boolean({ error: "enabled must be true or false" }),
});
