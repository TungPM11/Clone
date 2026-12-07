/**
 * Client-side mirrors of the plugin API shapes. They repeat the server types
 * (`src/server/plugins/*`) instead of importing them, so no server-only module
 * ends up in the client bundle.
 */

export type CatalogKind =
  | "integration"
  | "marketplace"
  | "mcp"
  | "skill"
  | "connector";

export interface CatalogEntry {
  id: string;
  kind: CatalogKind;
  name: string;
  description: string;
  serviceKey: string;
  featured: boolean;
  /** Public paths under `/plugin-logos/`; `dark: null` means "same as light". */
  logo: { light: string | null; dark: string | null };
  skill?: { author: string; installs: string; href: string; source: string };
}

export interface CatalogPage {
  entries: CatalogEntry[];
  total: number;
}

/** Kinds handled by the generic connections route (connectors have their own). */
export type GenericConnectionKind = "integration" | "marketplace" | "mcp";

export interface PublicConnection {
  kind: CatalogKind;
  catalogId: string;
  name: string;
  config: Record<string, string>;
  status: "connected" | "unreadable";
  updatedAt: string;
}

export type ConnectorProvider = "github" | "figma";

export type EnvScope = "npm" | "general";

export interface PublicEnvVar {
  name: string;
  scope: EnvScope;
  updatedAt: string;
  masked: "********";
  status: "set" | "unreadable";
}

export type SkillSource = "custom" | "zip" | "catalog";

export interface PublicSkill {
  id: string;
  slug: string;
  name: string;
  description: string;
  source: SkillSource;
  catalogId: string | null;
  enabled: boolean;
  contentChars: number;
  updatedAt: string;
}
