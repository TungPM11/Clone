import "server-only";

import { z } from "zod";
import {
  CONNECTOR_TOKEN,
  CONTROL_CHARS,
  CUSTOM_MCP_ID,
  HEADER_NAME,
  HTTPS_URL_PROBLEM_TEXT,
  httpsUrlProblem,
  MAX_SECRET_LENGTH,
  MAX_SERVER_NAME_LENGTH,
  MAX_URL_LENGTH,
} from "@/lib/plugins/rules";
import {
  type ConnectionInput,
  type ConnectionRow,
  upsertConnection,
} from "@/server/db/queries/plugins-store";
import { badRequestError } from "@/server/http/errors";
import { type CatalogKind, isCatalogKind } from "./catalog";
import { safeWrite } from "./safe-write";
import { decryptSecret, SecretUnreadableError } from "./secrets";

/** What the API returns for a connection: never a secret, a mask or a user id. */
export interface PublicConnection {
  kind: CatalogKind;
  catalogId: string;
  name: string;
  config: Record<string, string>;
  status: "connected" | "unreadable";
  updatedAt: string;
}

// Limits and patterns live in src/lib/plugins/rules.ts (shared with the
// client's pre-checks); re-exported here for the route handlers.
export {
  CUSTOM_MCP_ID,
  MAX_CUSTOM_MCP_CONNECTIONS,
  MAX_SECRET_LENGTH,
} from "@/lib/plugins/rules";

/** Kinds the generic connections route manages (connectors have their own). */
export type GenericConnectionKind = "integration" | "marketplace" | "mcp";
const GENERIC_KINDS: readonly GenericConnectionKind[] = [
  "integration",
  "marketplace",
  "mcp",
];

const CATALOG_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;

/**
 * Maps a full row to its public shape. The secret is decrypted only to learn
 * whether it is still readable; the plaintext is dropped at once. A secret
 * that no longer decrypts (AUTH_SECRET changed) is "unreadable"; any other
 * failure (e.g. AUTH_SECRET missing) is a server error and is rethrown.
 */
export function toPublicConnection(row: ConnectionRow): PublicConnection {
  let status: PublicConnection["status"] = "connected";
  if (row.secretEncrypted !== null) {
    try {
      decryptSecret(row.secretEncrypted);
    } catch (error) {
      if (!(error instanceof SecretUnreadableError)) {
        throw error;
      }
      status = "unreadable";
    }
  }
  const config: Record<string, string> = {};
  for (const [key, value] of Object.entries(row.config ?? {})) {
    if (typeof value === "string") {
      config[key] = value;
    }
  }
  return {
    kind: row.kind,
    catalogId: row.catalogId,
    name: row.name,
    config,
    status,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * upsertConnection, with database errors replaced by a plain message: the
 * driver's error text includes the query parameters (the ciphertext), and
 * handleRoute logs unexpected errors.
 */
export async function saveConnection(
  userId: string,
  input: ConnectionInput,
): Promise<ConnectionRow> {
  return safeWrite(
    () => upsertConnection(userId, input),
    "Failed to save the plugin connection",
  );
}

export function parseGenericKind(value: unknown): GenericConnectionKind {
  if (
    !(
      isCatalogKind(value) &&
      (GENERIC_KINDS as readonly string[]).includes(value)
    )
  ) {
    throw badRequestError("Invalid kind");
  }
  return value as GenericConnectionKind;
}

export function parseCatalogId(value: unknown): string {
  if (
    typeof value !== "string" ||
    !(CATALOG_ID.test(value) || CUSTOM_MCP_ID.test(value))
  ) {
    throw badRequestError("Invalid catalog id");
  }
  return value;
}

// Custom MCP url and integration baseUrl: public https URLs only. The rule
// (and its list of refused hosts) is `httpsUrlProblem` / `isPrivateHost` in
// src/lib/plugins/rules.ts, shared with the client's pre-check. The check is
// syntactic: whoever fetches such a URL later must resolve the name,
// re-check the resolved address and refuse redirects to private hosts.
function publicHttpsUrl(field: string) {
  return z
    .string({ error: `${field} must be a string` })
    .trim()
    .max(MAX_URL_LENGTH, `${field} is too long`)
    .superRefine((value, ctx) => {
      const problem = httpsUrlProblem(value);
      if (problem) {
        ctx.addIssue({
          code: "custom",
          message: `${field} ${HTTPS_URL_PROBLEM_TEXT[problem]}`,
        });
      }
    })
    .transform((value) => new URL(value).href);
}

const secretSchema = (field: string) =>
  z
    .string({ error: `${field} must be a string` })
    .max(
      MAX_SECRET_LENGTH,
      `${field} must be at most ${MAX_SECRET_LENGTH} characters`,
    )
    .trim()
    .min(1, `${field} is required`);

export const putConnectionBodySchema = z.strictObject({
  secret: secretSchema("secret"),
  config: z
    .strictObject({ baseUrl: publicHttpsUrl("baseUrl").optional() })
    .optional(),
});

export const customMcpBodySchema = z
  .strictObject({
    name: z
      .string({ error: "name must be a string" })
      .trim()
      .min(1, "name is required")
      .max(
        MAX_SERVER_NAME_LENGTH,
        `name must be at most ${MAX_SERVER_NAME_LENGTH} characters`,
      )
      .refine(
        (v) => !CONTROL_CHARS.test(v),
        "name contains invalid characters",
      ),
    url: publicHttpsUrl("url"),
    headerName: z
      .string({ error: "headerName must be a string" })
      .regex(HEADER_NAME, "headerName must be 1-64 letters, digits or dashes")
      .optional(),
    secret: secretSchema("secret").optional(),
  })
  .refine(
    (body) => body.headerName === undefined || body.secret !== undefined,
    {
      message: "headerName needs a secret",
    },
  );

export const connectorTokenBodySchema = z.strictObject({
  token: secretSchema("token").regex(
    CONNECTOR_TOKEN,
    "token contains invalid characters",
  ),
});
