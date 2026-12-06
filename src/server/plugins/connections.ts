import "server-only";

import { isIP } from "node:net";
import { z } from "zod";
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

export const MAX_SECRET_LENGTH = 4096;
export const MAX_CUSTOM_MCP_CONNECTIONS = 20;
const MAX_URL_LENGTH = 2048;

/** Kinds the generic connections route manages (connectors have their own). */
export type GenericConnectionKind = "integration" | "marketplace" | "mcp";
const GENERIC_KINDS: readonly GenericConnectionKind[] = [
  "integration",
  "marketplace",
  "mcp",
];

const CATALOG_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const CUSTOM_MCP_ID = /^custom-[0-9a-f-]{36}$/;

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

// Private-host rule (custom MCP url and integration baseUrl). These URLs are
// only stored today, but later features may fetch them, so hosts that point
// into the server's own network are refused up front: `localhost` and
// `*.localhost`, `*.local`, `*.internal`, single-label names (no dot), IPv4
// 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16 and
// 255.255.255.255 (the WHATWG URL parser normalizes forms such as
// `2130706433` to dotted quads first), and IPv6 ::, ::1, fc00::/7,
// fe80::/10 and IPv4-mapped ::ffff:0:0/96. This is a syntactic check only:
// whoever fetches such a URL later must resolve the name and re-check the
// address (DNS can point a public name at a private address).
const PRIVATE_IPV4: [number, number, number][] = [
  // [first octet, second octet min, second octet max]
  [0, 0, 255],
  [10, 0, 255],
  [100, 64, 127],
  [127, 0, 255],
  [169, 254, 254],
  [172, 16, 31],
  [192, 168, 168],
];

export function isPrivateHost(hostname: string): boolean {
  let host = hostname.toLowerCase();
  if (host.endsWith(".")) {
    host = host.slice(0, -1);
  }
  if (host.startsWith("[") && host.endsWith("]")) {
    const v6 = host.slice(1, -1);
    return (
      v6 === "::" ||
      v6 === "::1" ||
      /^f[cd][0-9a-f]{2}:/.test(v6) ||
      /^fe[89ab][0-9a-f]:/.test(v6) ||
      v6.startsWith("::ffff:")
    );
  }
  if (isIP(host) === 4) {
    const [a = -1, b = -1] = host.split(".").map(Number);
    if (host === "255.255.255.255") {
      return true;
    }
    return PRIVATE_IPV4.some(
      ([first, min, max]) => a === first && b >= min && b <= max,
    );
  }
  return (
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  );
}

/** Returns an error message, or null when the URL is an acceptable https URL. */
function publicHttpsUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "must be a valid URL";
  }
  if (url.protocol !== "https:") {
    return "must start with https://";
  }
  if (url.username || url.password) {
    return "must not contain credentials";
  }
  if (raw.includes("#")) {
    return "must not contain a fragment";
  }
  if (isPrivateHost(url.hostname)) {
    return "must not point to a private or local address";
  }
  return null;
}

function publicHttpsUrl(field: string) {
  return z
    .string({ error: `${field} must be a string` })
    .trim()
    .max(MAX_URL_LENGTH, `${field} is too long`)
    .superRefine((value, ctx) => {
      const problem = publicHttpsUrlProblem(value);
      if (problem) {
        ctx.addIssue({ code: "custom", message: `${field} ${problem}` });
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

const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;

export const customMcpBodySchema = z
  .strictObject({
    name: z
      .string({ error: "name must be a string" })
      .trim()
      .min(1, "name is required")
      .max(80, "name must be at most 80 characters")
      .refine(
        (v) => !CONTROL_CHARS.test(v),
        "name contains invalid characters",
      ),
    url: publicHttpsUrl("url"),
    headerName: z
      .string({ error: "headerName must be a string" })
      .regex(
        /^[A-Za-z0-9-]{1,64}$/,
        "headerName must be 1-64 letters, digits or dashes",
      )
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
    /^[\x21-\x7E]+$/,
    "token contains invalid characters",
  ),
});
