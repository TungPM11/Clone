import { MAX_SECRET_CHARS } from "./connection-state";
import type { ConnectorProvider, PublicConnection } from "./types";

/** Pure helpers for the Connectors section (GitHub, Figma). */

export const CONNECTOR_PROVIDERS = [
  "github",
  "figma",
] as const satisfies readonly ConnectorProvider[];

export function isConnectorProvider(id: string): id is ConnectorProvider {
  return (CONNECTOR_PROVIDERS as readonly string[]).includes(id);
}

export type ConnectorStatus =
  | { state: "none" }
  | { state: "connected" | "unreadable"; login?: string };

/** The linked state of a connector and its account login (user data: text only). */
export function connectorState(
  connections: readonly Pick<
    PublicConnection,
    "kind" | "catalogId" | "status" | "config"
  >[],
  provider: ConnectorProvider,
): ConnectorStatus {
  const found = connections.find(
    (c) => c.kind === "connector" && c.catalogId === provider,
  );
  if (!found) {
    return { state: "none" };
  }
  const login = found.config.login;
  return typeof login === "string" && login !== ""
    ? { state: found.status, login }
    : { state: found.status };
}

export function connectorHint(label: string): string {
  return `Validated with ${label}, stored encrypted, never shown again`;
}

const PRINTABLE_ASCII = /^[\x21-\x7E]+$/;

/** Mirrors the server's token schema (trimmed, printable ASCII, <= 4096). */
export function validateConnectorToken(value: string): string | null {
  if (value.length > MAX_SECRET_CHARS) {
    return `The token must be at most ${MAX_SECRET_CHARS} characters`;
  }
  const token = value.trim();
  if (token === "") {
    return "Enter a token";
  }
  if (!PRINTABLE_ASCII.test(token)) {
    return "The token contains invalid characters";
  }
  return null;
}
