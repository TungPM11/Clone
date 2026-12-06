import { requestJson } from "@/lib/http-client";
import type {
  CatalogKind,
  CatalogPage,
  ConnectorProvider,
  GenericConnectionKind,
  PublicConnection,
  PublicEnvVar,
  PublicSkill,
} from "./types";

/**
 * Typed wrappers for every `/api/plugins/*` route. Errors surface as
 * `ApiRequestError` with the server's readable message (see `requestJson`);
 * request bodies (secrets, values, skill text) are never logged here.
 */

const segment = encodeURIComponent;

export const pluginUrls = {
  catalog: "/api/plugins/catalog",
  connections: "/api/plugins/connections",
  connection: (kind: GenericConnectionKind, catalogId: string) =>
    `/api/plugins/connections/${segment(kind)}/${segment(catalogId)}`,
  customMcp: "/api/plugins/connections/mcp-custom",
  connector: (provider: ConnectorProvider) =>
    `/api/plugins/connectors/${segment(provider)}`,
  env: "/api/plugins/env",
  envVar: (name: string) => `/api/plugins/env/${segment(name)}`,
  skills: "/api/plugins/skills",
  skillImport: "/api/plugins/skills/import",
  catalogSkill: (catalogId: string) =>
    `/api/plugins/skills/catalog/${segment(catalogId)}`,
  skill: (id: string) => `/api/plugins/skills/${segment(id)}`,
} as const;

/** SWR keys (the global SWR fetcher calls `requestJson` with the key). */
export const CONNECTIONS_CACHE_KEY = pluginUrls.connections;
export const ENV_VARS_CACHE_KEY = pluginUrls.env;
export const SKILLS_CACHE_KEY = pluginUrls.skills;

// Catalog

export function fetchCatalogPage(
  kind: CatalogKind,
  { offset, limit }: { offset: number; limit: number },
  init: { signal?: AbortSignal } = {},
): Promise<CatalogPage> {
  const params = new URLSearchParams({
    kind,
    offset: String(offset),
    limit: String(limit),
  });
  return requestJson<CatalogPage>(
    `${pluginUrls.catalog}?${params}`,
    init,
    "Failed to load the plugin catalog",
  );
}

// Connections (Vercel Connect, Marketplace, MCP)

export function fetchConnections(): Promise<{
  connections: PublicConnection[];
}> {
  return requestJson(pluginUrls.connections, {}, "Failed to load connections");
}

export async function putConnection(
  kind: GenericConnectionKind,
  catalogId: string,
  body: { secret: string; config?: { baseUrl?: string } },
): Promise<PublicConnection> {
  const { connection } = await requestJson<{ connection: PublicConnection }>(
    pluginUrls.connection(kind, catalogId),
    { method: "PUT", json: body },
    "Failed to save the connection",
  );
  return connection;
}

export async function deleteConnection(
  kind: GenericConnectionKind,
  catalogId: string,
): Promise<void> {
  await requestJson(
    pluginUrls.connection(kind, catalogId),
    { method: "DELETE" },
    "Failed to delete the connection",
  );
}

export async function createCustomMcp(body: {
  name: string;
  url: string;
  headerName?: string;
  secret?: string;
}): Promise<PublicConnection> {
  const { connection } = await requestJson<{ connection: PublicConnection }>(
    pluginUrls.customMcp,
    { method: "POST", json: body },
    "Failed to add the MCP server",
  );
  return connection;
}

// Connectors (GitHub, Figma)

export async function putConnector(
  provider: ConnectorProvider,
  token: string,
): Promise<PublicConnection> {
  const { connection } = await requestJson<{ connection: PublicConnection }>(
    pluginUrls.connector(provider),
    { method: "PUT", json: { token } },
    "Failed to link the account",
  );
  return connection;
}

export async function deleteConnector(
  provider: ConnectorProvider,
): Promise<void> {
  await requestJson(
    pluginUrls.connector(provider),
    { method: "DELETE" },
    "Failed to unlink the account",
  );
}

// Environment variables

export function fetchEnvVars(): Promise<{ variables: PublicEnvVar[] }> {
  return requestJson(
    pluginUrls.env,
    {},
    "Failed to load environment variables",
  );
}

export async function putEnvVar(
  name: string,
  value: string,
): Promise<PublicEnvVar> {
  const { variable } = await requestJson<{ variable: PublicEnvVar }>(
    pluginUrls.envVar(name),
    { method: "PUT", json: { value } },
    "Failed to save the variable",
  );
  return variable;
}

export async function deleteEnvVar(name: string): Promise<void> {
  await requestJson(
    pluginUrls.envVar(name),
    { method: "DELETE" },
    "Failed to delete the variable",
  );
}

// Skills

export function fetchSkills(): Promise<{ skills: PublicSkill[] }> {
  return requestJson(pluginUrls.skills, {}, "Failed to load skills");
}

export async function createSkill(body: {
  name: string;
  /** Required by the API; may be empty. */
  description: string;
  content: string;
}): Promise<PublicSkill> {
  const { skill } = await requestJson<{ skill: PublicSkill }>(
    pluginUrls.skills,
    { method: "POST", json: body },
    "Failed to create the skill",
  );
  return skill;
}

/** Uploads a ZIP holding one SKILL.md (multipart, single field `file`). */
export async function importSkillZip(file: File): Promise<PublicSkill> {
  const form = new FormData();
  form.append("file", file);
  const { skill } = await requestJson<{ skill: PublicSkill }>(
    pluginUrls.skillImport,
    { method: "POST", body: form },
    "Failed to import the skill",
  );
  return skill;
}

export async function connectCatalogSkill(
  catalogId: string,
): Promise<PublicSkill> {
  const { skill } = await requestJson<{ skill: PublicSkill }>(
    pluginUrls.catalogSkill(catalogId),
    { method: "POST" },
    "Failed to connect the skill",
  );
  return skill;
}

export async function setSkillEnabled(
  id: string,
  enabled: boolean,
): Promise<PublicSkill> {
  const { skill } = await requestJson<{ skill: PublicSkill }>(
    pluginUrls.skill(id),
    { method: "PATCH", json: { enabled } },
    "Failed to update the skill",
  );
  return skill;
}

export async function deleteSkill(id: string): Promise<void> {
  await requestJson(
    pluginUrls.skill(id),
    { method: "DELETE" },
    "Failed to delete the skill",
  );
}
