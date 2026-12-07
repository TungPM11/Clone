import {
  ENV_NAME,
  MAX_ENV_NAME_LENGTH,
  MAX_ENV_VALUE_LENGTH,
  RESERVED_NPM_NAMES,
} from "@/lib/plugins/rules";
import type { PublicEnvVar } from "./types";

/**
 * Pure helpers for the Environment Variables section. The validators run the
 * server's own rules (`src/lib/plugins/rules.ts`) as a UX pre-check; the
 * server stays the authority. Values are write-only: nothing here ever sees
 * one except the length check before submitting.
 */

export { MAX_ENV_VARS } from "@/lib/plugins/rules";

/** The `npm` row manages exactly these names (case-sensitive). */
export const NPM_VARIABLES = RESERVED_NPM_NAMES;

export type NpmVariable = (typeof NPM_VARIABLES)[number];

export function isNpmVariable(name: string): name is NpmVariable {
  return (NPM_VARIABLES as readonly string[]).includes(name);
}

/** Which dialog manages a variable. */
export function envScreenFor(name: string): "npm" | "general" {
  return isNpmVariable(name) ? "npm" : "general";
}

const START = /^[A-Za-z_]/;
const BODY = /^[A-Za-z0-9_]*$/;

/** The shared rule `ENV_NAME`, with a message saying what is wrong. */
export function validateEnvName(name: string): string | null {
  if (ENV_NAME.test(name)) {
    return null;
  }
  if (name === "") {
    return "Enter a name";
  }
  if (!BODY.test(name)) {
    return "Use only letters, digits and underscores";
  }
  if (!START.test(name)) {
    return "The name must start with a letter or underscore";
  }
  return `The name must be at most ${MAX_ENV_NAME_LENGTH} characters`;
}

/** An empty value is allowed (the server stores it as given). */
export function validateEnvValue(value: string): string | null {
  return value.length > MAX_ENV_VALUE_LENGTH
    ? "The value must be at most 8 192 characters"
    : null;
}
export function splitEnvVars<T extends Pick<PublicEnvVar, "name">>(
  variables: readonly T[],
): { npm: T[]; general: T[] } {
  const npm: T[] = [];
  const general: T[] = [];
  for (const variable of variables) {
    (isNpmVariable(variable.name) ? npm : general).push(variable);
  }
  return { npm, general };
}
