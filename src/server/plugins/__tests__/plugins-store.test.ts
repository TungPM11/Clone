import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/connection";
import {
  countEnvVars,
  countSkills,
  deleteConnection,
  deleteEnvVar,
  deleteSkill,
  getConnection,
  getEnvVarEncrypted,
  insertSkill,
  listConnectionRowsForStatus,
  listConnections,
  listEnabledSkills,
  listEnabledSkillsForPrompt,
  listEnvVarRowsForStatus,
  listEnvVars,
  listSkills,
  SKILL_PROMPT_CONTENT_CHARS,
  SkillSlugTakenError,
  setSkillEnabled,
  upsertConnection,
  upsertEnvVar,
} from "@/server/db/queries/plugins-store";
import {
  env_variables,
  plugin_connections,
  skills,
  users,
} from "@/server/db/schema";
import { createTestUser, resetDb } from "@/test/db";

let a: string;
let b: string;

beforeEach(async () => {
  await resetDb();
  a = await createTestUser();
  b = await createTestUser();
});

const conn = (secretEncrypted: string | null, name = "GitHub") => ({
  kind: "connector" as const,
  catalogId: "github",
  name,
  config: { org: "x" },
  secretEncrypted,
});

// Rows inserted back to back can share a created_at on a fast machine; wait so
// the order-by-created_at assertions below do not depend on the slug tie-break.
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 15));

const skill = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug,
  name: `Name ${slug}`,
  description: `Desc ${slug}`,
  content: `Content of ${slug}`,
  source: "custom" as const,
  catalogId: null,
  ...extra,
});

describe("connections", () => {
  it("connections are unique per (user, kind, catalogId) and upsert replaces the secret", async () => {
    const first = await upsertConnection(a, conn("enc-1"));
    await new Promise((r) => setTimeout(r, 5));
    const second = await upsertConnection(a, conn("enc-2", "Renamed"));
    expect(second.id).toBe(first.id);
    expect(second.createdAt).toEqual(first.createdAt);
    expect(second.updatedAt.getTime()).toBeGreaterThan(
      first.updatedAt.getTime(),
    );
    expect(second.name).toBe("Renamed");
    expect(second.secretEncrypted).toBe("enc-2");
    const rows = await getDb()
      .select()
      .from(plugin_connections)
      .where(eq(plugin_connections.user_id, a));
    expect(rows).toHaveLength(1);
    const got = await getConnection(a, "connector", "github");
    expect(got?.secretEncrypted).toBe("enc-2");
  });

  it("listConnections has no secret field", async () => {
    await upsertConnection(a, conn("enc-1"));
    const [row] = await listConnections(a);
    expect(Object.keys(row ?? {}).sort()).toEqual(
      [
        "catalogId",
        "config",
        "createdAt",
        "hasSecret",
        "id",
        "kind",
        "name",
        "updatedAt",
      ].sort(),
    );
    expect(row?.hasSecret).toBe(true);
  });

  it("user B cannot see, update or delete user A's connections", async () => {
    await upsertConnection(a, conn("enc-a"));
    expect(await listConnections(b)).toEqual([]);
    expect(await getConnection(b, "connector", "github")).toBeNull();
    expect(await deleteConnection(b, "connector", "github")).toBe(false);
    // Same key for B creates B's own row, A's stays untouched.
    await upsertConnection(b, conn("enc-b", "B"));
    expect(
      (await getConnection(a, "connector", "github"))?.secretEncrypted,
    ).toBe("enc-a");
    expect(
      (await getConnection(b, "connector", "github"))?.secretEncrypted,
    ).toBe("enc-b");
    expect(await deleteConnection(a, "connector", "github")).toBe(true);
    expect(await getConnection(b, "connector", "github")).not.toBeNull();
    expect(await deleteConnection(a, "connector", "github")).toBe(false);
  });

  it("listConnectionRowsForStatus is user scoped and ordered by creation", async () => {
    await upsertConnection(a, conn("enc-a1"));
    await new Promise((r) => setTimeout(r, 5));
    await upsertConnection(a, {
      kind: "mcp",
      catalogId: "docs-search",
      name: "Docs Search",
      config: {},
      secretEncrypted: null,
    });
    await upsertConnection(b, conn("enc-b"));
    const rows = await listConnectionRowsForStatus(a);
    expect(rows.map((r) => [r.kind, r.catalogId, r.secretEncrypted])).toEqual([
      ["connector", "github", "enc-a1"],
      ["mcp", "docs-search", null],
    ]);
    expect(rows.every((r) => r.userId === a)).toBe(true);
    expect(await listConnectionRowsForStatus(b)).toHaveLength(1);
  });
});

describe("env vars", () => {
  it("listEnvVars never returns values", async () => {
    await upsertEnvVar(a, "TOKEN", "enc-v1");
    const list = await listEnvVars(a);
    expect(list).toHaveLength(1);
    expect(Object.keys(list[0] ?? {}).sort()).toEqual(["name", "updatedAt"]);
    expect(JSON.stringify(list)).not.toContain("enc-v1");
    expect(await getEnvVarEncrypted(a, "TOKEN")).toBe("enc-v1");
  });

  it("upsertEnvVar returns the row's updatedAt", async () => {
    const saved = await upsertEnvVar(a, "TOKEN", "enc-v1");
    const [row] = await getDb()
      .select()
      .from(env_variables)
      .where(eq(env_variables.user_id, a));
    expect(saved).toEqual({ updatedAt: row?.updated_at });
  });

  it("listEnvVarRowsForStatus is user scoped, ordered by name, with ciphertext", async () => {
    await upsertEnvVar(a, "B_TOKEN", "enc-b");
    await upsertEnvVar(a, "A_TOKEN", "enc-a");
    await upsertEnvVar(b, "C_TOKEN", "enc-c");
    const rows = await listEnvVarRowsForStatus(a);
    expect(rows.map((r) => [r.name, r.valueEncrypted])).toEqual([
      ["A_TOKEN", "enc-a"],
      ["B_TOKEN", "enc-b"],
    ]);
    expect(rows.every((r) => r.updatedAt instanceof Date)).toBe(true);
  });

  it("upsert replaces the value and keeps id and created_at", async () => {
    await upsertEnvVar(a, "TOKEN", "enc-v1");
    const [before] = await getDb()
      .select()
      .from(env_variables)
      .where(eq(env_variables.user_id, a));
    await new Promise((r) => setTimeout(r, 5));
    await upsertEnvVar(a, "TOKEN", "enc-v2");
    const rows = await getDb()
      .select()
      .from(env_variables)
      .where(eq(env_variables.user_id, a));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(before?.id);
    expect(rows[0]?.created_at).toEqual(before?.created_at);
    expect(rows[0]?.updated_at.getTime()).toBeGreaterThan(
      before?.updated_at.getTime() ?? 0,
    );
    expect(await getEnvVarEncrypted(a, "TOKEN")).toBe("enc-v2");
  });

  it("user B cannot see, update or delete user A's env vars", async () => {
    await upsertEnvVar(a, "TOKEN", "enc-a");
    expect(await listEnvVars(b)).toEqual([]);
    expect(await getEnvVarEncrypted(b, "TOKEN")).toBeNull();
    expect(await deleteEnvVar(b, "TOKEN")).toBe(false);
    await upsertEnvVar(b, "TOKEN", "enc-b");
    expect(await getEnvVarEncrypted(a, "TOKEN")).toBe("enc-a");
    expect(await getEnvVarEncrypted(b, "TOKEN")).toBe("enc-b");
    expect(await deleteEnvVar(a, "TOKEN")).toBe(true);
    expect(await getEnvVarEncrypted(b, "TOKEN")).toBe("enc-b");
    expect(await deleteEnvVar(a, "TOKEN")).toBe(false);
  });
});

describe("skills", () => {
  it("skills slug uniqueness is per user", async () => {
    await insertSkill(a, skill("deploy"));
    await expect(insertSkill(a, skill("deploy"))).rejects.toBeInstanceOf(
      SkillSlugTakenError,
    );
    const other = await insertSkill(b, skill("deploy"));
    expect(other.slug).toBe("deploy");
    expect(await countSkills(a)).toBe(1);
  });

  it("listSkills has no content field", async () => {
    await insertSkill(a, skill("one"));
    const [row] = await listSkills(a);
    expect(Object.keys(row ?? {}).sort()).toEqual(
      [
        "catalogId",
        "contentChars",
        "description",
        "enabled",
        "id",
        "name",
        "slug",
        "source",
        "updatedAt",
      ].sort(),
    );
    expect(row?.contentChars).toBe("Content of one".length);
  });

  it("deleting a user's skill returns false for another user", async () => {
    const s = await insertSkill(a, skill("one"));
    expect(await deleteSkill(b, s.id)).toBe(false);
    expect(await countSkills(a)).toBe(1);
    expect(await deleteSkill(a, s.id)).toBe(true);
    expect(await deleteSkill(a, s.id)).toBe(false);
  });

  it("setSkillEnabled returns false for another user's skill", async () => {
    const s = await insertSkill(a, skill("one"));
    expect(await setSkillEnabled(b, s.id, false)).toBe(false);
    expect((await listEnabledSkills(a)).map((x) => x.slug)).toEqual(["one"]);
    expect(await setSkillEnabled(a, s.id, false)).toBe(true);
    expect(await listEnabledSkills(a)).toEqual([]);
    expect(await listSkills(b)).toEqual([]);
  });

  it("listEnabledSkills returns only enabled skills of that user in order, with content", async () => {
    await insertSkill(a, skill("zeta"));
    await tick();
    const off = await insertSkill(a, skill("off"));
    await tick();
    await insertSkill(a, skill("alpha"));
    await insertSkill(b, skill("theirs"));
    await setSkillEnabled(a, off.id, false);
    const list = await listEnabledSkills(a);
    expect(list.map((s) => s.slug)).toEqual(["zeta", "alpha"]);
    expect(list[0]?.content).toBe("Content of zeta");
    const summaries = await listSkills(a);
    expect(summaries.map((s) => s.slug)).toEqual(["zeta", "off", "alpha"]);
  });

  it("listEnabledSkillsForPrompt loads only a content prefix of each enabled skill", async () => {
    const long = `${"日".repeat(SKILL_PROMPT_CONTENT_CHARS)}TAIL`;
    await insertSkill(a, skill("zeta", { content: long }));
    await tick();
    const off = await insertSkill(a, skill("off"));
    await tick();
    await insertSkill(a, skill("alpha"));
    await insertSkill(b, skill("theirs"));
    await setSkillEnabled(a, off.id, false);
    const list = await listEnabledSkillsForPrompt(a);
    expect(list).toEqual([
      {
        name: "Name zeta",
        description: "Desc zeta",
        content: "日".repeat(SKILL_PROMPT_CONTENT_CHARS),
      },
      {
        name: "Name alpha",
        description: "Desc alpha",
        content: "Content of alpha",
      },
    ]);
  });

  it("counts are per user", async () => {
    await insertSkill(a, skill("one"));
    await insertSkill(a, skill("two"));
    await insertSkill(b, skill("one"));
    await upsertEnvVar(a, "X", "e");
    expect(await countSkills(a)).toBe(2);
    expect(await countSkills(b)).toBe(1);
    expect(await countEnvVars(a)).toBe(1);
    expect(await countEnvVars(b)).toBe(0);
  });
});

describe("cascade", () => {
  it("deleting the user removes their plugin rows", async () => {
    await upsertConnection(a, conn("e"));
    await upsertEnvVar(a, "X", "e");
    await insertSkill(a, skill("one"));
    await upsertEnvVar(b, "X", "e");
    await getDb().delete(users).where(eq(users.id, a));
    const db = getDb();
    expect(await db.select().from(plugin_connections)).toHaveLength(0);
    expect(await db.select().from(skills)).toHaveLength(0);
    expect(await db.select().from(env_variables)).toHaveLength(1);
  });
});
