import type { PublicSkill, SkillSource } from "./types";

/**
 * Pure helpers for the Skills section: client-side checks for the "Create a
 * skill" and "Import from ZIP" dialogs (mirroring `src/server/plugins/skills.ts`
 * and `skill-zip.ts` as a UX pre-check only: the server stays the authority)
 * and the list transforms used by the optimistic updates.
 */

export const MAX_SKILL_NAME_CHARS = 160;
export const MAX_SKILL_DESCRIPTION_CHARS = 1000;
/** Content limit in UTF-8 bytes (the counter shows characters). */
export const MAX_SKILL_CONTENT_BYTES = 102_400;
export const MAX_ZIP_BYTES = 1_048_576;

const ZIP_NAME = /\.zip$/i;

/** Checks a picked file before uploading it: an error message, or null. */
export function skillFileOk(file: {
  name: string;
  size: number;
}): string | null {
  if (!ZIP_NAME.test(file.name)) {
    return "Choose a .zip file";
  }
  if (file.size < 1) {
    return "The file is empty";
  }
  if (file.size > MAX_ZIP_BYTES) {
    return "The ZIP file is larger than 1 MB";
  }
  return null;
}

export function validateSkillName(value: string): string | null {
  if (value.trim() === "") {
    return "Enter a name";
  }
  if (value.length > MAX_SKILL_NAME_CHARS) {
    return `The name must be at most ${MAX_SKILL_NAME_CHARS} characters`;
  }
  return null;
}

export function validateSkillDescription(value: string): string | null {
  return value.length > MAX_SKILL_DESCRIPTION_CHARS
    ? `The description must be at most ${MAX_SKILL_DESCRIPTION_CHARS} characters`
    : null;
}

const encoder = new TextEncoder();

export function validateSkillContent(value: string): string | null {
  if (value.trim() === "") {
    return "Enter the instructions";
  }
  if (
    value.length > MAX_SKILL_CONTENT_BYTES ||
    encoder.encode(value).length > MAX_SKILL_CONTENT_BYTES
  ) {
    return "The instructions must be at most 100 KB";
  }
  return null;
}

export function skillFormErrors(values: {
  name: string;
  description: string;
  content: string;
}) {
  return {
    name: validateSkillName(values.name),
    description: validateSkillDescription(values.description),
    content: validateSkillContent(values.content),
  };
}

/** `102400` -> `102 400` (the counter's format). */
export function formatCount(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function skillSourceLabel(source: SkillSource): string {
  switch (source) {
    case "custom":
      return "Custom";
    case "zip":
      return "ZIP";
    default:
      return "skills.sh";
  }
}

/** The user's skill connected from a catalog entry, if any. */
export function catalogSkillFor<
  T extends Pick<PublicSkill, "source" | "catalogId">,
>(skills: readonly T[], catalogId: string): T | undefined {
  return skills.find(
    (s) => s.source === "catalog" && s.catalogId === catalogId,
  );
}

/** Skills the user created or imported (shown under the catalog rows). */
export function ownSkills<T extends Pick<PublicSkill, "source">>(
  skills: readonly T[],
): T[] {
  return skills.filter((s) => s.source === "custom" || s.source === "zip");
}

type SkillList = { skills: PublicSkill[] };

/** Optimistic toggle: one skill's `enabled` changes, the rest stay as they are. */
export function withSkillEnabled(
  data: SkillList | undefined,
  id: string,
  enabled: boolean,
): SkillList {
  return {
    skills: (data?.skills ?? []).map((s) =>
      s.id === id ? { ...s, enabled } : s,
    ),
  };
}

/** Puts the server's copy of a skill into the list (replace by id, or append). */
export function withSkill(
  data: SkillList | undefined,
  skill: PublicSkill,
): SkillList {
  const skills = data?.skills ?? [];
  return skills.some((s) => s.id === skill.id)
    ? { skills: skills.map((s) => (s.id === skill.id ? skill : s)) }
    : { skills: [...skills, skill] };
}
