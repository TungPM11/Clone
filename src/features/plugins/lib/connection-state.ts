import {
  CONTROL_CHARS,
  HEADER_NAME,
  HTTPS_URL_PROBLEM_TEXT,
  httpsUrlProblem,
  isCustomMcpId,
  MAX_SECRET_LENGTH,
  MAX_SERVER_NAME_LENGTH,
} from "@/lib/plugins/rules";
import type { CatalogEntry, PublicConnection } from "./types";

/**
 * Pure helpers for the Connect / Manage / custom MCP dialogs: a row's
 * connection state, the user's custom MCP servers as rows, and the client-side
 * validators. The validators run the server's own rules
 * (`src/lib/plugins/rules.ts`) as a UX pre-check only: the server stays the
 * authority.
 */

export { isCustomMcpId };

export type ConnectionState = "connected" | "unreadable" | "none";

type EntryRef = { kind: string; id: string };
type ConnectionRef = {
  kind: string;
  catalogId: string;
  status: "connected" | "unreadable";
};

export function findConnection<T extends ConnectionRef>(
  entry: EntryRef,
  connections: readonly T[],
): T | undefined {
  return connections.find(
    (c) => c.kind === entry.kind && c.catalogId === entry.id,
  );
}

/** A row's state: matched by kind AND catalog id; `unreadable` passes through. */
export function connectionState(
  entry: EntryRef,
  connections: readonly ConnectionRef[],
): ConnectionState {
  return findConnection(entry, connections)?.status ?? "none";
}

/** Row states for one section: catalog id -> state, for `kind` only. */
export function connectionStates(
  kind: string,
  connections: readonly ConnectionRef[],
): Map<string, ConnectionState> {
  const states = new Map<string, ConnectionState>();
  for (const c of connections) {
    if (c.kind === kind) {
      states.set(c.catalogId, c.status);
    }
  }
  return states;
}

function originOf(raw: string | undefined): string {
  if (!raw) {
    return "";
  }
  try {
    const { origin } = new URL(raw);
    return origin === "null" ? "" : origin;
  } catch {
    return "";
  }
}

/**
 * The user's custom MCP servers as catalog-like rows (newest first), shown at
 * the top of the MCP list with a letter avatar. The description is the
 * server URL's origin only (no path or query).
 */
export function customMcpEntries(
  connections: readonly PublicConnection[],
): CatalogEntry[] {
  return connections
    .filter((c) => c.kind === "mcp" && isCustomMcpId(c.catalogId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((c) => ({
      id: c.catalogId,
      kind: "mcp",
      name: c.name,
      description: originOf(c.config.url),
      serviceKey: "",
      featured: false,
      logo: { light: null, dark: null },
    }));
}

// Validators: each returns an error message, or null when the value is fine.

export function validateSecret(value: string): string | null {
  if (value.length > MAX_SECRET_LENGTH) {
    return `The credential must be at most ${MAX_SECRET_LENGTH} characters`;
  }
  if (value.trim() === "") {
    return "Enter a credential";
  }
  return null;
}

export function validateServerName(value: string): string | null {
  const name = value.trim();
  if (name === "") {
    return "Enter a name";
  }
  if (name.length > MAX_SERVER_NAME_LENGTH) {
    return `The name must be at most ${MAX_SERVER_NAME_LENGTH} characters`;
  }
  if (CONTROL_CHARS.test(name)) {
    return "The name contains invalid characters";
  }
  return null;
}

export function validateHeaderName(value: string): string | null {
  return HEADER_NAME.test(value)
    ? null
    : "The header name must be 1-64 letters, digits or dashes";
}

export function validateHttpsUrl(
  value: string,
  { allowPrivate }: { allowPrivate: boolean },
): string | null {
  const problem = httpsUrlProblem(value, { allowPrivate });
  switch (problem) {
    case null:
      return null;
    case "missing":
      return "Enter a URL";
    case "invalid":
      return "Enter a valid URL";
    default:
      return `The URL ${HTTPS_URL_PROBLEM_TEXT[problem]}`;
  }
}
