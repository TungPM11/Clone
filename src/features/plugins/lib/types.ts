/**
 * The plugin API shapes, as the server declares them. Type-only re-exports:
 * TypeScript erases them, so no server-only module (nor anything it
 * imports) ends up in the client bundle, and client and server can never
 * drift apart.
 */

export type { SkillSource } from "@/server/db/schema";
export type { CatalogEntry, CatalogKind } from "@/server/plugins/catalog";
export type {
  GenericConnectionKind,
  PublicConnection,
} from "@/server/plugins/connections";
export type { ConnectorProvider } from "@/server/plugins/connectors";
export type { EnvScope, PublicEnvVar } from "@/server/plugins/env-vars";
export type { PublicSkill } from "@/server/plugins/skills";

import type { listCatalog } from "@/server/plugins/catalog";

/** One page of the catalog API (`GET /api/plugins/catalog`). */
export type CatalogPage = ReturnType<typeof listCatalog>;
