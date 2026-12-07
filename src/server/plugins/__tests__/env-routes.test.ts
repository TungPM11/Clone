import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userId: "" }));

// next-auth cannot load under vitest; requireUserId is mocked below anyway.
vi.mock("@/server/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/http/request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/http/request")>();
  const { unauthorizedError } = await import("@/server/http/errors");
  return {
    ...actual,
    requireUserId: vi.fn(async () => {
      if (!mocks.userId) {
        throw unauthorizedError();
      }
      return mocks.userId;
    }),
    // The real same-origin check: test requests carry no Origin header.
    assertSameOrigin: vi.fn(actual.assertSameOrigin),
  };
});

import {
  DELETE as deleteRoute,
  PUT as putRoute,
} from "@/app/api/plugins/env/[name]/route";
import { GET as listRoute } from "@/app/api/plugins/env/route";
import { getDb } from "@/server/db/connection";
import * as store from "@/server/db/queries/plugins-store";
import { env_variables } from "@/server/db/schema";
import { scopeOf } from "@/server/plugins/env-vars";
import {
  PLUGIN_WRITE_LIMIT,
  resetPluginWriteLimitForTests,
} from "@/server/plugins/rate-limit";
import { createTestUser, resetDb } from "@/test/db";

const VALUE = "ghp_DISTINCTIVE-value-QzWx-9f3";
const ORIGIN = "http://localhost";

const request = (method: string, body?: unknown, headers = {}) =>
  new Request(`${ORIGIN}/api/plugins/env/x`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (name: string) => ({ params: Promise.resolve({ name }) });

const put = (name: string, body: unknown, headers = {}) =>
  putRoute(request("PUT", body, headers), ctx(name));
const del = (name: string) => deleteRoute(request("DELETE"), ctx(name));
const list = () => listRoute(new Request(`${ORIGIN}/api/plugins/env`));

async function listBody(): Promise<{ variables: Record<string, unknown>[] }> {
  const res = await list();
  expect(res.status).toBe(200);
  return res.json();
}

async function rowOf(userId: string, name: string) {
  const [row] = await getDb()
    .select()
    .from(env_variables)
    .where(
      and(eq(env_variables.user_id, userId), eq(env_variables.name, name)),
    );
  return row;
}

let userA: string;
let userB: string;

beforeEach(async () => {
  await resetDb();
  userA = await createTestUser();
  userB = await createTestUser();
  mocks.userId = userA;
  resetPluginWriteLimitForTests();
});

const originalSecret = process.env.AUTH_SECRET;

afterEach(() => {
  if (originalSecret === undefined) {
    delete process.env.AUTH_SECRET;
  } else {
    process.env.AUTH_SECRET = originalSecret;
  }
  vi.restoreAllMocks();
});

describe("environment variables api", () => {
  it("list never contains values and masked is a constant", async () => {
    expect(await listBody()).toEqual({ variables: [] });
    await put("B_SHORT", { value: "x" });
    await put("A_LONG", { value: VALUE.repeat(20) });
    await put("C_EMPTY", { value: "" });

    const res = await list();
    const text = await res.text();
    expect(text).not.toContain(VALUE);
    expect(text).not.toContain("DISTINCTIVE");
    const { variables } = JSON.parse(text);
    expect(variables.map((v: { name: string }) => v.name)).toEqual([
      "A_LONG",
      "B_SHORT",
      "C_EMPTY",
    ]);
    for (const v of variables) {
      expect(Object.keys(v).sort()).toEqual([
        "masked",
        "name",
        "scope",
        "status",
        "updatedAt",
      ]);
      expect(v.masked).toBe("********");
      expect(v.status).toBe("set");
      expect(Number.isNaN(Date.parse(v.updatedAt))).toBe(false);
    }
  });

  it("PUT stores the value encrypted (db row starts with v1.)", async () => {
    const res = await put("API_KEY", { value: VALUE });
    expect(res.status).toBe(200);
    const { variable } = await res.json();
    expect(variable).toEqual({
      name: "API_KEY",
      scope: "general",
      updatedAt: expect.any(String),
      masked: "********",
      status: "set",
    });
    const row = await rowOf(userA, "API_KEY");
    expect(variable.updatedAt).toBe(row?.updated_at.toISOString());
    expect(row?.value_encrypted.startsWith("v1.")).toBe(true);
    expect(row?.value_encrypted).not.toContain(VALUE);
  });

  it.each([
    "1abc",
    "with space",
    "a-b",
    "a".repeat(129),
    "",
    "../x",
    "caf\u00e9",
    "\u00fcber",
  ])("invalid name %j -> 400 before any DB access", async (name) => {
    const upsert = vi.spyOn(store, "upsertEnvVar");
    const count = vi.spyOn(store, "countEnvVars");
    const remove = vi.spyOn(store, "deleteEnvVar");
    const res = await put(name, { value: VALUE });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(VALUE);
    expect((await del(name)).status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("accepts names of 1 and 128 characters, case-sensitive", async () => {
    expect((await put("_", { value: "1" })).status).toBe(200);
    expect((await put("a".repeat(128), { value: "1" })).status).toBe(200);
    expect((await put("Token", { value: "1" })).status).toBe(200);
    expect((await put("TOKEN", { value: "2" })).status).toBe(200);
    expect((await listBody()).variables).toHaveLength(4);
  });

  it("value over 8 KB -> 400, exactly 8192 and empty are accepted", async () => {
    const tooLong = `${VALUE}${"x".repeat(8192)}`;
    const res = await put("BIG", { value: tooLong });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(VALUE);
    expect(await rowOf(userA, "BIG")).toBeUndefined();
    expect((await put("BIG", { value: "x".repeat(8192) })).status).toBe(200);
    expect((await put("EMPTY", { value: "" })).status).toBe(200);
  });

  it("stores the value as given, untrimmed", async () => {
    await put("PADDED", { value: "  a b  " });
    const encrypted = await store.getEnvVarEncrypted(userA, "PADDED");
    const { decryptSecret } = await import("@/server/plugins/secrets");
    expect(decryptSecret(encrypted ?? "")).toBe("  a b  ");
  });

  it("rejects unknown keys and non-string or missing values", async () => {
    for (const body of [
      { value: VALUE, extra: 1 },
      { value: 12 },
      { value: null },
      {},
      [],
    ]) {
      const res = await put("A", body);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain(VALUE);
    }
    expect(await rowOf(userA, "A")).toBeUndefined();
  });

  it("101st variable -> 409 and the first 100 stay; updates at 100 work", async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      user_id: userA,
      name: `VAR_${i}`,
      value_encrypted: "v1.seed",
    }));
    await getDb().insert(env_variables).values(rows);

    const res = await put("ONE_TOO_MANY", { value: VALUE });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("You can store up to 100 variables");
    expect(JSON.stringify(body)).not.toContain(VALUE);
    expect(await store.countEnvVars(userA)).toBe(100);
    expect(await rowOf(userA, "ONE_TOO_MANY")).toBeUndefined();

    const update = await put("VAR_7", { value: VALUE });
    expect(update.status).toBe(200);
    expect(
      (await rowOf(userA, "VAR_7"))?.value_encrypted.startsWith("v1."),
    ).toBe(true);
    expect(await store.countEnvVars(userA)).toBe(100);

    // another user has their own quota
    mocks.userId = userB;
    expect((await put("ONE_TOO_MANY", { value: "b" })).status).toBe(200);
  });

  it("scope is npm for NPM_TOKEN and NPM_RC, general otherwise", async () => {
    expect(scopeOf("NPM_TOKEN")).toBe("npm");
    expect(scopeOf("NPM_RC")).toBe("npm");
    expect(scopeOf("npm_token")).toBe("general");
    expect(scopeOf("NPM_TOKEN_2")).toBe("general");
    expect(scopeOf("VITE_X")).toBe("general");

    await put("NPM_TOKEN", { value: "t" });
    await put("NPM_RC", { value: "r" });
    await put("npm_token", { value: "l" });
    await put("OTHER", { value: "o" });
    const scopes = Object.fromEntries(
      (await listBody()).variables.map((v) => [v.name, v.scope]),
    );
    expect(scopes).toEqual({
      NPM_TOKEN: "npm",
      NPM_RC: "npm",
      npm_token: "general",
      OTHER: "general",
    });
  });

  it("user isolation: B cannot read, overwrite or delete A's variable", async () => {
    await put("SHARED_NAME", { value: VALUE });
    const before = (await rowOf(userA, "SHARED_NAME"))?.value_encrypted;

    mocks.userId = userB;
    expect((await listBody()).variables).toEqual([]);
    expect((await put("SHARED_NAME", { value: "b-value" })).status).toBe(200);
    expect((await del("SHARED_NAME")).status).toBe(200);
    expect(await rowOf(userB, "SHARED_NAME")).toBeUndefined();

    expect((await rowOf(userA, "SHARED_NAME"))?.value_encrypted).toBe(before);
    mocks.userId = userA;
    expect((await listBody()).variables).toHaveLength(1);
  });

  it("upsert replaces the value and bumps updatedAt", async () => {
    await put("ROTATE", { value: "first" });
    const first = await rowOf(userA, "ROTATE");
    await new Promise((r) => setTimeout(r, 20));
    const res = await put("ROTATE", { value: "second" });
    expect(res.status).toBe(200);
    const second = await rowOf(userA, "ROTATE");
    expect(second?.value_encrypted).not.toBe(first?.value_encrypted);
    expect(second?.updated_at.getTime()).toBeGreaterThan(
      first?.updated_at.getTime() ?? 0,
    );
    const { decryptSecret } = await import("@/server/plugins/secrets");
    expect(decryptSecret(second?.value_encrypted ?? "")).toBe("second");
    expect((await listBody()).variables).toHaveLength(1);
  });

  it("DELETE is idempotent", async () => {
    await put("GONE", { value: "x" });
    for (let i = 0; i < 2; i++) {
      const res = await del("GONE");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    }
    expect(await rowOf(userA, "GONE")).toBeUndefined();
  });

  it("no response or error body ever contains the submitted value", async () => {
    const seen: string[] = [];
    const record = async (res: Response) => {
      seen.push(`${res.status} ${await res.text()}`);
    };
    await record(await put("OK_NAME", { value: VALUE }));
    await record(await put("1bad", { value: VALUE }));
    await record(await put("OK_NAME", { value: VALUE, extra: VALUE }));
    await record(await put("OK_NAME", { value: [VALUE] }));
    await record(await put("OK_NAME", { value: VALUE + "x".repeat(9000) }));
    await record(
      await put("OK_NAME", { value: VALUE }, { origin: "http://evil.test" }),
    );
    await record(await list());
    await record(await del("OK_NAME"));
    mocks.userId = "";
    await record(await put("OK_NAME", { value: VALUE }));
    expect(seen.length).toBe(9);
    expect(seen.join("\n")).not.toContain(VALUE);
    expect(seen.join("\n")).not.toContain("DISTINCTIVE");
  });

  it("unauthenticated -> 401 before validation", async () => {
    mocks.userId = "";
    expect((await list()).status).toBe(401);
    expect((await put("1bad", { value: "x" })).status).toBe(401);
    expect((await del("1bad")).status).toBe(401);
  });

  it("cross-origin mutating requests are rejected", async () => {
    const evil = { origin: "http://evil.test" };
    expect((await put("X", { value: "v" }, evil)).status).toBe(403);
    expect(
      (await deleteRoute(request("DELETE", undefined, evil), ctx("X"))).status,
    ).toBe(403);
    expect(await rowOf(userA, "X")).toBeUndefined();
  });

  it("rate limit: the 61st write -> 429", async () => {
    for (let i = 0; i < PLUGIN_WRITE_LIMIT; i++) {
      const res = i % 2 === 0 ? await put("R", { value: "v" }) : await del("R");
      expect(res.status).toBe(200);
    }
    expect((await put("R", { value: "v" })).status).toBe(429);
    expect((await del("R")).status).toBe(429);
    expect((await list()).status).toBe(200);
  });

  it("a DB failure mid-PUT yields a plain message without the value", async () => {
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.spyOn(store, "upsertEnvVar").mockImplementation(async (_u, _n, enc) => {
      throw new Error(`insert failed: params ${enc} ${VALUE}`);
    });
    const res = await put("BOOM", { value: VALUE });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain(VALUE);
    expect(text).not.toContain("v1.");
    expect(JSON.stringify(errors.mock.calls)).not.toContain(VALUE);
    expect(JSON.stringify(errors.mock.calls)).not.toContain("v1.");
  });
});

describe("unreadable values", () => {
  it("after changing AUTH_SECRET the list returns 200 with status unreadable", async () => {
    process.env.AUTH_SECRET = "first-secret-for-env-test";
    await put("OLD_KEY", { value: VALUE });
    process.env.AUTH_SECRET = "second-secret-for-env-test";
    await put("NEW_KEY", { value: VALUE });

    const res = await list();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(VALUE);
    expect(text).not.toContain("DISTINCTIVE");
    expect(text).not.toContain("v1.");
    const { variables } = JSON.parse(text);
    expect(
      variables.map((v: { name: string; status: string }) => [
        v.name,
        v.status,
      ]),
    ).toEqual([
      ["NEW_KEY", "set"],
      ["OLD_KEY", "unreadable"],
    ]);
  });

  it("PUT repairs an unreadable value", async () => {
    process.env.AUTH_SECRET = "first-secret-for-env-test";
    await put("OLD_KEY", { value: VALUE });
    process.env.AUTH_SECRET = "second-secret-for-env-test";
    expect((await listBody()).variables[0]?.status).toBe("unreadable");

    const res = await put("OLD_KEY", { value: "replacement-value" });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("replacement-value");
    expect(JSON.parse(text).variable.status).toBe("set");
    expect((await listBody()).variables[0]?.status).toBe("set");
  });

  it("a non-SecretUnreadable decrypt failure is not swallowed", async () => {
    await put("SOME_KEY", { value: VALUE });
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SECRET", "");
    try {
      const res = await list();
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain("unreadable");
    } finally {
      vi.unstubAllEnvs();
    }
    expect(errors).toHaveBeenCalled();
  });

  it("PUT answers from the upsert itself (no re-read of the list)", async () => {
    const reread = vi.spyOn(store, "listEnvVars");
    const res = await put("FRESH", { value: "v" });
    expect(res.status).toBe(200);
    expect(reread).not.toHaveBeenCalled();
  });
});

describe("caching", () => {
  it("the list is per user: Cache-Control private, no-store", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});
