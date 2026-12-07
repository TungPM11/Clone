import "server-only";

import { z } from "zod";
import type { EnvVarStatusRow } from "@/server/db/queries/plugins-store";
import { badRequestError } from "@/server/http/errors";
import { decryptSecret, SecretUnreadableError } from "./secrets";

export const MAX_ENV_VARS = 100;
export const MAX_ENV_VALUE_LENGTH = 8192;

/** The variables the "npm" row of the catalog manages; all others are "general". */
export const RESERVED_NPM_NAMES = ["NPM_TOKEN", "NPM_RC"] as const;

export type EnvScope = "npm" | "general";

/** What the API returns for a variable: never a value, nor anything derived from it. */
export interface PublicEnvVar {
  name: string;
  scope: EnvScope;
  updatedAt: string;
  masked: "********";
  /** "unreadable": the stored value no longer decrypts (AUTH_SECRET changed). */
  status: "set" | "unreadable";
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/**
 * Names are case-sensitive and stored as given, so `npm_token` is a general
 * variable, not the npm one.
 */
export function scopeOf(name: string): EnvScope {
  return (RESERVED_NPM_NAMES as readonly string[]).includes(name)
    ? "npm"
    : "general";
}

/** Returns the name unchanged, or throws a 400. */
export function validateEnvName(name: unknown): string {
  if (typeof name !== "string" || !ENV_NAME.test(name)) {
    throw badRequestError(
      "Variable names use letters, digits and underscores, start with a letter or underscore, and have at most 128 characters",
    );
  }
  return name;
}

// The value is stored as given (not trimmed); an empty value is allowed.
export const putEnvBodySchema = z.strictObject({
  value: z
    .string({ error: "value must be a string" })
    .max(
      MAX_ENV_VALUE_LENGTH,
      `value must be at most ${MAX_ENV_VALUE_LENGTH} characters`,
    ),
});

/**
 * Maps a row to its public shape. The value is decrypted only to learn
 * whether it is still readable; the plaintext is dropped at once. A value
 * that no longer decrypts (AUTH_SECRET changed) is "unreadable"; any other
 * failure (e.g. AUTH_SECRET missing) is a server error and is rethrown.
 */
export function toPublicEnvVar(row: EnvVarStatusRow): PublicEnvVar {
  let status: PublicEnvVar["status"] = "set";
  try {
    decryptSecret(row.valueEncrypted);
  } catch (error) {
    if (!(error instanceof SecretUnreadableError)) {
      throw error;
    }
    status = "unreadable";
  }
  return {
    name: row.name,
    scope: scopeOf(row.name),
    updatedAt: row.updatedAt.toISOString(),
    masked: "********",
    status,
  };
}
