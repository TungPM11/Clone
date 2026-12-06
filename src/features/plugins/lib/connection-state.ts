import type { CatalogEntry, PublicConnection } from "./types";

/**
 * Pure helpers for the Connect / Manage / custom MCP dialogs: a row's
 * connection state, the user's custom MCP servers as rows, and the client-side
 * validators. The validators mirror the server's rules
 * (`src/server/plugins/connections.ts`) as a UX pre-check only: the server
 * stays the authority.
 */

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

/** Same shape as the server's id for custom MCP connections. */
export const CUSTOM_MCP_ID = /^custom-[0-9a-f-]{36}$/;

export function isCustomMcpId(id: string): boolean {
  return CUSTOM_MCP_ID.test(id);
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

export const MAX_SECRET_CHARS = 4096;
export const MAX_SERVER_NAME_CHARS = 80;

export function validateSecret(value: string): string | null {
  if (value.length > MAX_SECRET_CHARS) {
    return `The credential must be at most ${MAX_SECRET_CHARS} characters`;
  }
  if (value.trim() === "") {
    return "Enter a credential";
  }
  return null;
}

const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;

export function validateServerName(value: string): string | null {
  const name = value.trim();
  if (name === "") {
    return "Enter a name";
  }
  if (name.length > MAX_SERVER_NAME_CHARS) {
    return `The name must be at most ${MAX_SERVER_NAME_CHARS} characters`;
  }
  if (CONTROL_CHARS.test(name)) {
    return "The name contains invalid characters";
  }
  return null;
}

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;

export function validateHeaderName(value: string): string | null {
  return HEADER_NAME.test(value)
    ? null
    : "The header name must be 1-64 letters, digits or dashes";
}

// [first octet, second octet min, second octet max]
const PRIVATE_IPV4: readonly [number, number, number][] = [
  [0, 0, 255],
  [10, 0, 255],
  [100, 64, 127],
  [127, 0, 255],
  [169, 254, 254],
  [172, 16, 31],
  [192, 168, 168],
];

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Mirrors the server's `isPrivateHost` (hostname as the URL parser gives it). */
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
  const v4 = IPV4.exec(host);
  if (v4) {
    if (host === "255.255.255.255") {
      return true;
    }
    const a = Number(v4[1]);
    const b = Number(v4[2]);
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

export function validateHttpsUrl(
  value: string,
  { allowPrivate }: { allowPrivate: boolean },
): string | null {
  const raw = value.trim();
  if (raw === "") {
    return "Enter a URL";
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a valid URL";
  }
  if (url.protocol !== "https:") {
    return "The URL must start with https://";
  }
  if (url.username || url.password) {
    return "The URL must not contain credentials";
  }
  if (raw.includes("#")) {
    return "The URL must not contain a fragment";
  }
  if (!allowPrivate && isPrivateHost(url.hostname)) {
    return "The URL must not point to a private or local address";
  }
  return null;
}
