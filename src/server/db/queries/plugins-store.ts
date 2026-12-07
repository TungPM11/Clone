import "server-only";

import { and, asc, count, eq, sql } from "drizzle-orm";
import type { CatalogKind } from "@/server/plugins/catalog";
import { getDb } from "../connection";
import {
  env_variables,
  plugin_connections,
  type SkillSource,
  skills,
} from "../schema";

/** Full connection row; `secretEncrypted` is ciphertext, server-side use only. */
export interface ConnectionRow {
  id: string;
  userId: string;
  kind: CatalogKind;
  catalogId: string;
  name: string;
  config: Record<string, string>;
  secretEncrypted: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConnectionSummary {
  id: string;
  kind: CatalogKind;
  catalogId: string;
  name: string;
  config: Record<string, string>;
  hasSecret: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConnectionInput {
  kind: CatalogKind;
  catalogId: string;
  name: string;
  config: Record<string, string>;
  secretEncrypted: string | null;
}

export interface EnvVarSummary {
  name: string;
  updatedAt: Date;
}

/** An env row with its ciphertext: server-side use only, never serialized. */
export interface EnvVarStatusRow extends EnvVarSummary {
  valueEncrypted: string;
}

export interface SkillRow {
  id: string;
  userId: string;
  slug: string;
  name: string;
  description: string;
  content: string;
  source: SkillSource;
  catalogId: string | null;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface SkillSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  source: SkillSource;
  catalogId: string | null;
  enabled: boolean;
  contentChars: number;
  updatedAt: Date;
}

export interface SkillInput {
  slug: string;
  name: string;
  description: string;
  content: string;
  source: SkillSource;
  catalogId: string | null;
}

export class SkillSlugTakenError extends Error {
  constructor() {
    super("A skill with this slug already exists");
    this.name = "SkillSlugTakenError";
  }
}

const SKILLS_SLUG_CONSTRAINT = "skills_user_id_slug_unique";

function isSlugConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (typeof current === "object") {
      const e = current as { code?: unknown; constraint_name?: unknown };
      if (e.code === "23505" && e.constraint_name === SKILLS_SLUG_CONSTRAINT) {
        return true;
      }
      current = (current as { cause?: unknown }).cause;
    } else {
      return false;
    }
  }
  return false;
}

const connectionColumns = {
  id: plugin_connections.id,
  userId: plugin_connections.user_id,
  kind: plugin_connections.kind,
  catalogId: plugin_connections.catalog_id,
  name: plugin_connections.name,
  config: plugin_connections.config,
  secretEncrypted: plugin_connections.secret_encrypted,
  createdAt: plugin_connections.created_at,
  updatedAt: plugin_connections.updated_at,
};

const skillColumns = {
  id: skills.id,
  userId: skills.user_id,
  slug: skills.slug,
  name: skills.name,
  description: skills.description,
  content: skills.content,
  source: skills.source,
  catalogId: skills.catalog_id,
  enabled: skills.enabled,
  createdAt: skills.created_at,
  updatedAt: skills.updated_at,
};

export async function upsertConnection(
  userId: string,
  input: ConnectionInput,
): Promise<ConnectionRow> {
  const [row] = await getDb()
    .insert(plugin_connections)
    .values({
      user_id: userId,
      kind: input.kind,
      catalog_id: input.catalogId,
      name: input.name,
      config: input.config,
      secret_encrypted: input.secretEncrypted,
    })
    .onConflictDoUpdate({
      target: [
        plugin_connections.user_id,
        plugin_connections.kind,
        plugin_connections.catalog_id,
      ],
      set: {
        name: input.name,
        config: input.config,
        secret_encrypted: input.secretEncrypted,
        updated_at: sql`now()`,
      },
    })
    .returning(connectionColumns);
  if (!row) {
    throw new Error("Failed to save connection");
  }
  return row;
}

/** Never serialize the result to clients: it has no secret, but keep it that way. */
export async function listConnections(
  userId: string,
): Promise<ConnectionSummary[]> {
  return getDb()
    .select({
      id: plugin_connections.id,
      kind: plugin_connections.kind,
      catalogId: plugin_connections.catalog_id,
      name: plugin_connections.name,
      config: plugin_connections.config,
      hasSecret: sql<boolean>`${plugin_connections.secret_encrypted} is not null`,
      createdAt: plugin_connections.created_at,
      updatedAt: plugin_connections.updated_at,
    })
    .from(plugin_connections)
    .where(eq(plugin_connections.user_id, userId))
    .orderBy(asc(plugin_connections.created_at), asc(plugin_connections.id));
}

/**
 * SERVER-ONLY: full rows including the encrypted secret, so the API can tell
 * whether each secret is still readable. Map every row to a PublicConnection
 * (`toPublicConnection` in src/server/plugins/connections.ts) immediately;
 * never serialize, log or return these rows.
 */
export async function listConnectionRowsForStatus(
  userId: string,
): Promise<ConnectionRow[]> {
  return getDb()
    .select(connectionColumns)
    .from(plugin_connections)
    .where(eq(plugin_connections.user_id, userId))
    .orderBy(asc(plugin_connections.created_at), asc(plugin_connections.id));
}

/**
 * Returns the encrypted secret: for server-side use only. The result must
 * never be serialized to clients.
 */
export async function getConnection(
  userId: string,
  kind: CatalogKind,
  catalogId: string,
): Promise<ConnectionRow | null> {
  const [row] = await getDb()
    .select(connectionColumns)
    .from(plugin_connections)
    .where(
      and(
        eq(plugin_connections.user_id, userId),
        eq(plugin_connections.kind, kind),
        eq(plugin_connections.catalog_id, catalogId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function deleteConnection(
  userId: string,
  kind: CatalogKind,
  catalogId: string,
): Promise<boolean> {
  const rows = await getDb()
    .delete(plugin_connections)
    .where(
      and(
        eq(plugin_connections.user_id, userId),
        eq(plugin_connections.kind, kind),
        eq(plugin_connections.catalog_id, catalogId),
      ),
    )
    .returning({ id: plugin_connections.id });
  return rows.length > 0;
}

export async function listEnvVars(userId: string): Promise<EnvVarSummary[]> {
  return getDb()
    .select({ name: env_variables.name, updatedAt: env_variables.updated_at })
    .from(env_variables)
    .where(eq(env_variables.user_id, userId))
    .orderBy(asc(env_variables.name));
}

/**
 * SERVER-ONLY: names with their ciphertext, so the API can tell whether each
 * value is still readable. Map every row to a PublicEnvVar (`toPublicEnvVar`
 * in src/server/plugins/env-vars.ts) immediately; never serialize, log or
 * return these rows.
 */
export async function listEnvVarRowsForStatus(
  userId: string,
): Promise<EnvVarStatusRow[]> {
  return getDb()
    .select({
      name: env_variables.name,
      valueEncrypted: env_variables.value_encrypted,
      updatedAt: env_variables.updated_at,
    })
    .from(env_variables)
    .where(eq(env_variables.user_id, userId))
    .orderBy(asc(env_variables.name));
}

/**
 * Returns ciphertext: for server-side use only. The result must never be
 * serialized to clients.
 */
export async function getEnvVarEncrypted(
  userId: string,
  name: string,
): Promise<string | null> {
  const [row] = await getDb()
    .select({ value: env_variables.value_encrypted })
    .from(env_variables)
    .where(and(eq(env_variables.user_id, userId), eq(env_variables.name, name)))
    .limit(1);
  return row?.value ?? null;
}

export async function upsertEnvVar(
  userId: string,
  name: string,
  valueEncrypted: string,
): Promise<{ updatedAt: Date }> {
  const [row] = await getDb()
    .insert(env_variables)
    .values({ user_id: userId, name, value_encrypted: valueEncrypted })
    .onConflictDoUpdate({
      target: [env_variables.user_id, env_variables.name],
      set: { value_encrypted: valueEncrypted, updated_at: sql`now()` },
    })
    .returning({ updatedAt: env_variables.updated_at });
  if (!row) {
    throw new Error("Failed to save the environment variable");
  }
  return row;
}

export async function deleteEnvVar(
  userId: string,
  name: string,
): Promise<boolean> {
  const rows = await getDb()
    .delete(env_variables)
    .where(and(eq(env_variables.user_id, userId), eq(env_variables.name, name)))
    .returning({ id: env_variables.id });
  return rows.length > 0;
}

export async function countEnvVars(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(env_variables)
    .where(eq(env_variables.user_id, userId));
  return row?.total ?? 0;
}

export async function listSkills(userId: string): Promise<SkillSummary[]> {
  return getDb()
    .select({
      id: skills.id,
      slug: skills.slug,
      name: skills.name,
      description: skills.description,
      source: skills.source,
      catalogId: skills.catalog_id,
      enabled: skills.enabled,
      contentChars: sql<number>`char_length(${skills.content})`.mapWith(Number),
      updatedAt: skills.updated_at,
    })
    .from(skills)
    .where(eq(skills.user_id, userId))
    .orderBy(asc(skills.created_at), asc(skills.slug));
}

/** Full rows including content, enabled skills only. Server-side only. */
export async function listEnabledSkills(userId: string): Promise<SkillRow[]> {
  return getDb()
    .select(skillColumns)
    .from(skills)
    .where(and(eq(skills.user_id, userId), eq(skills.enabled, true)))
    .orderBy(asc(skills.created_at), asc(skills.slug));
}

/**
 * Characters of each skill's content the prompt builder loads. The prompt
 * shows at most a ~400-character excerpt of the body (after the front
 * matter) inside a total budget of `SKILLS_CHARS` (default 1 200), so the
 * first 4 000 characters are plenty; skills can hold up to 100 KB.
 */
export const SKILL_PROMPT_CONTENT_CHARS = 4000;

/**
 * The enabled skills for the prompt builder, in order: name, description
 * and only the first SKILL_PROMPT_CONTENT_CHARS characters of the content.
 * Server-side only.
 */
export async function listEnabledSkillsForPrompt(
  userId: string,
): Promise<{ name: string; description: string; content: string }[]> {
  return getDb()
    .select({
      name: skills.name,
      description: skills.description,
      content: sql<string>`left(${skills.content}, ${sql.raw(String(SKILL_PROMPT_CONTENT_CHARS))})`,
    })
    .from(skills)
    .where(and(eq(skills.user_id, userId), eq(skills.enabled, true)))
    .orderBy(asc(skills.created_at), asc(skills.slug));
}

export async function insertSkill(
  userId: string,
  input: SkillInput,
): Promise<SkillRow> {
  try {
    const [row] = await getDb()
      .insert(skills)
      .values({
        user_id: userId,
        slug: input.slug,
        name: input.name,
        description: input.description,
        content: input.content,
        source: input.source,
        catalog_id: input.catalogId,
      })
      .returning(skillColumns);
    if (!row) {
      throw new Error("Failed to save skill");
    }
    return row;
  } catch (error) {
    if (isSlugConflict(error)) {
      throw new SkillSlugTakenError();
    }
    throw error;
  }
}

export async function setSkillEnabled(
  userId: string,
  id: string,
  enabled: boolean,
): Promise<boolean> {
  const rows = await getDb()
    .update(skills)
    .set({ enabled, updated_at: sql`now()` })
    .where(and(eq(skills.user_id, userId), eq(skills.id, id)))
    .returning({ id: skills.id });
  return rows.length > 0;
}

export async function deleteSkill(
  userId: string,
  id: string,
): Promise<boolean> {
  const rows = await getDb()
    .delete(skills)
    .where(and(eq(skills.user_id, userId), eq(skills.id, id)))
    .returning({ id: skills.id });
  return rows.length > 0;
}

export async function countSkills(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(skills)
    .where(eq(skills.user_id, userId));
  return row?.total ?? 0;
}
