import type { PublicEnvVar } from "./types";

/**
 * Pure helpers for the Environment Variables section. The validators mirror
 * the server's rules (`src/server/plugins/env-vars.ts`) as a UX pre-check;
 * the server stays the authority. Values are write-only: nothing here ever
 * sees one except the length check before submitting.
 */

/** The `npm` row manages exactly these names (case-sensitive). */
export const NPM_VARIABLES = ["NPM_TOKEN", "NPM_RC"] as const;

export type NpmVariable = (typeof NPM_VARIABLES)[number];

export const MAX_ENV_NAME_CHARS = 128;
export const MAX_ENV_VALUE_CHARS = 8192;
export const MAX_ENV_VARS = 100;

export function isNpmVariable(name: string): name is NpmVariable {
  return (NPM_VARIABLES as readonly string[]).includes(name);
}

/** Which dialog manages a variable. */
export function envScreenFor(name: string): "npm" | "general" {
  return isNpmVariable(name) ? "npm" : "general";
}

const START = /^[A-Za-z_]/;
const BODY = /^[A-Za-z0-9_]*$/;

/** Same rule as the server: `^[A-Za-z_][A-Za-z0-9_]{0,127}$`. */
export function validateEnvName(name: string): string | null {
  if (name === "") {
    return "Enter a name";
  }
  if (!START.test(name)) {
    return BODY.test(name)
      ? "The name must start with a letter or underscore"
      : "Use only letters, digits and underscores";
  }
  if (!BODY.test(name)) {
    return "Use only letters, digits and underscores";
  }
  if (name.length > MAX_ENV_NAME_CHARS) {
    return `The name must be at most ${MAX_ENV_NAME_CHARS} characters`;
  }
  return null;
}

/** An empty value is allowed (the server stores it as given). */
export function validateEnvValue(value: string): string | null {
  return value.length > MAX_ENV_VALUE_CHARS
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
