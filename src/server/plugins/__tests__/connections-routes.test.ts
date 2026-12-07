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
  DELETE as deleteConnectionRoute,
  PUT as putConnection,
} from "@/app/api/plugins/connections/[kind]/[catalogId]/route";
import { POST as postCustomMcp } from "@/app/api/plugins/connections/mcp-custom/route";
import { GET as listConnectionsRoute } from "@/app/api/plugins/connections/route";
import {
  DELETE as deleteConnectorRoute,
  PUT as putConnector,
} from "@/app/api/plugins/connectors/[provider]/route";
import { getDb } from "@/server/db/connection";
import { plugin_connections } from "@/server/db/schema";
import { FIXTURE_DIR, setCatalogDirForTests } from "@/server/plugins/catalog";
import { setFetchForTests } from "@/server/plugins/connectors";
import { resetPluginWriteLimitForTests } from "@/server/plugins/rate-limit";
import { createTestUser, resetDb } from "@/test/db";

const SECRET = "sk-live-SUPER-secret-value-QzWx";
const ORIGIN = "http://localhost";

const request = (method: string, body?: unknown, headers = {}) =>
  new Request(`${ORIGIN}/api/plugins/x`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const ctx = (kind: string, catalogId: string) => ({
  params: Promise.resolve({ kind, catalogId }),
});
const providerCtx = (provider: string) => ({
  params: Promise.resolve({ provider }),
});

const put = (kind: string, catalogId: string, body: unknown) =>
  putConnection(request("PUT", body), ctx(kind, catalogId));
const del = (kind: string, catalogId: string) =>
  deleteConnectionRoute(request("DELETE"), ctx(kind, catalogId));
const list = () => listConnectionsRoute(new Request(`${ORIGIN}/api/x`));
const postMcp = (body: unknown) => postCustomMcp(request("POST", body));
const putToken = (provider: string, token: string) =>
  putConnector(request("PUT", { token }), providerCtx(provider));

async function listBody(): Promise<{
  connections: Record<string, unknown>[];
}> {
  const res = await list();
  expect(res.status).toBe(200);
  return res.json();
}

async function rowsOf(userId: string) {
  return getDb()
    .select()
    .from(plugin_connections)
    .where(eq(plugin_connections.user_id, userId));
}

/** A fetch stub answering with JSON; records the calls. */
function jsonFetch(status: number, body: unknown) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
}

let userA: string;
let userB: string;
const originalSecret = process.env.AUTH_SECRET;

beforeEach(async () => {
  await resetDb();
  userA = await createTestUser();
  userB = await createTestUser();
  mocks.userId = userA;
  setCatalogDirForTests(FIXTURE_DIR);
  resetPluginWriteLimitForTests();
  setFetchForTests(null);
});

afterEach(() => {
  setCatalogDirForTests(null);
  setFetchForTests(null);
  if (originalSecret === undefined) {
    delete process.env.AUTH_SECRET;
  } else {
    process.env.AUTH_SECRET = originalSecret;
  }
  vi.restoreAllMocks();
});

describe("connections api", () => {
  it("list is empty at first and shows a connected entry after PUT", async () => {
    expect(await listBody()).toEqual({ connections: [] });

    const res = await put("integration", "slack", { secret: SECRET });
    expect(res.status).toBe(200);
    const { connection } = await res.json();
    expect(connection).toEqual({
      kind: "integration",
      catalogId: "slack",
      name: "Slack",
      config: {},
      status: "connected",
      updatedAt: expect.any(String),
    });
    expect(Number.isNaN(Date.parse(connection.updatedAt))).toBe(false);

    const body = await listBody();
    expect(body.connections).toEqual([connection]);
    expect(Object.keys(body.connections[0] ?? {}).sort()).toEqual([
      "catalogId",
      "config",
      "kind",
      "name",
      "status",
      "updatedAt",
    ]);
  });

  it("the PUT response, the list and every error body never contain the submitted secret", async () => {
    const seen: string[] = [];
    const record = async (res: Response) => {
      seen.push(`${res.status} ${await res.text()}`);
    };
    await record(
      await put("integration", "slack", {
        secret: SECRET,
        config: { baseUrl: "https://slack.example.com" },
      }),
    );
    await record(await list());
    // Error paths that receive the secret in the body.
    await record(await put("integration", "nope", { secret: SECRET }));
    await record(await put("skill", "slack", { secret: SECRET }));
    await record(await put("integration", "BAD", { secret: SECRET }));
    await record(
      await put("integration", "slack", { secret: SECRET, extra: SECRET }),
    );
    await record(
      await put("integration", "slack", {
        secret: SECRET,
        config: { baseUrl: `http://${SECRET}.example.com` },
      }),
    );
    await record(await put("integration", "slack", { secret: 42 }));
    await record(
      await put("integration", "slack", { secret: SECRET.repeat(200) }),
    );
    await record(
      await postMcp({
        name: "Mine",
        url: `https://user:${SECRET}@mcp.example.com`,
        secret: SECRET,
      }),
    );
    await record(
      await postMcp({
        name: "Mine",
        url: "https://mcp.example.com",
        secret: SECRET,
      }),
    );
    await record(await list());
    const rejected = jsonFetch(401, { message: `bad token ${SECRET}` });
    setFetchForTests(rejected);
    await record(await putToken("github", SECRET));
    setFetchForTests(jsonFetch(500, { message: `oops ${SECRET}` }));
    await record(await putToken("github", SECRET));

    expect(seen.length).toBeGreaterThan(10);
    const all = seen.join("\n");
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(SECRET.slice(-4));
    expect(all).not.toContain("v1.");
    expect(all).not.toContain("hasSecret");
  });

  it("user B's list does not show user A's connection and B's DELETE of A's entry is a no-op", async () => {
    expect((await put("integration", "slack", { secret: SECRET })).status).toBe(
      200,
    );
    const [rowA] = await rowsOf(userA);

    mocks.userId = userB;
    expect(await listBody()).toEqual({ connections: [] });
    const res = await del("integration", "slack");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await rowsOf(userA)).toEqual([rowA]);

    // B's PUT of the same catalog id creates B's own row only.
    expect(
      (await put("integration", "slack", { secret: "b-secret" })).status,
    ).toBe(200);
    expect(await rowsOf(userA)).toEqual([rowA]);
    expect(await rowsOf(userB)).toHaveLength(1);
  });

  it("DELETE removes the caller's entry and is idempotent", async () => {
    await put("marketplace", "auth-kit", { secret: SECRET });
    for (let i = 0; i < 2; i += 1) {
      const res = await del("marketplace", "auth-kit");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    }
    expect(await listBody()).toEqual({ connections: [] });
  });

  it("unknown catalog id -> 404", async () => {
    const res = await put("integration", "does-not-exist", { secret: SECRET });
    expect(res.status).toBe(404);
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("kind connector/skill on the generic route -> 400", async () => {
    for (const kind of ["connector", "skill", "bogus", "", "MCP"]) {
      const id = kind === "connector" ? "github" : "frontend-design";
      expect((await put(kind, id, { secret: SECRET })).status, kind).toBe(400);
      expect((await del(kind, id)).status, kind).toBe(400);
    }
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("malformed catalog ids -> 400", async () => {
    for (const id of [
      "../x",
      "..",
      "Slack",
      "a".repeat(129),
      "",
      "-slack",
      "sl ack",
      "slack/x",
      "slack%00",
    ]) {
      expect(
        (await put("integration", id, { secret: SECRET })).status,
        id,
      ).toBe(400);
      expect((await del("integration", id)).status, id).toBe(400);
    }
    // 128 chars is still a valid id shape (then 404: not in the catalog).
    expect(
      (await put("integration", "a".repeat(128), { secret: SECRET })).status,
    ).toBe(404);
  });

  it("secret > 4096 chars -> 400", async () => {
    expect(
      (await put("integration", "slack", { secret: "x".repeat(4097) })).status,
    ).toBe(400);
    expect(
      (await put("integration", "slack", { secret: "x".repeat(4096) })).status,
    ).toBe(200);
  });

  it("rejects empty or whitespace-only secrets, bad bodies and unknown keys", async () => {
    for (const body of [
      { secret: "" },
      { secret: "   \n\t " },
      {},
      { secret: SECRET, name: "Evil name" },
      {
        secret: SECRET,
        config: { baseUrl: "https://x.example.com", other: "1" },
      },
      { secret: SECRET, config: "x" },
      null,
      [],
      "secret",
    ]) {
      expect(
        (await put("integration", "slack", body)).status,
        JSON.stringify(body),
      ).toBe(400);
    }
    const bad = await putConnection(
      new Request(`${ORIGIN}/api/x`, { method: "PUT", body: "{not json" }),
      ctx("integration", "slack"),
    );
    expect(bad.status).toBe(400);
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("stores the name from the catalog and the baseUrl in config", async () => {
    const res = await put("integration", "stripe", {
      secret: SECRET,
      config: { baseUrl: "https://api.stripe.example.com/v1" },
    });
    expect(res.status).toBe(200);
    const { connection } = await res.json();
    expect(connection.name).toBe("Stripe");
    expect(connection.config).toEqual({
      baseUrl: "https://api.stripe.example.com/v1",
    });
  });

  it("baseUrl must be https without credentials, fragment or private host", async () => {
    for (const baseUrl of [
      "http://api.example.com",
      "https://user:pass@api.example.com",
      "https://user@api.example.com",
      "https://api.example.com/#frag",
      "https://localhost/x",
      "https://127.0.0.1",
      "javascript:alert(1)",
      "not a url",
      "",
    ]) {
      expect(
        (
          await put("integration", "slack", {
            secret: SECRET,
            config: { baseUrl },
          })
        ).status,
        baseUrl,
      ).toBe(400);
    }
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("stores the secret only encrypted", async () => {
    await put("mcp", "docs-search", { secret: SECRET });
    const [row] = await rowsOf(userA);
    expect(row?.secret_encrypted?.startsWith("v1.")).toBe(true);
    expect(JSON.stringify(row)).not.toContain(SECRET);
  });

  it("unauthenticated list and writes -> 401", async () => {
    mocks.userId = "";
    expect((await list()).status).toBe(401);
    expect((await put("integration", "slack", { secret: SECRET })).status).toBe(
      401,
    );
    expect((await del("integration", "slack")).status).toBe(401);
    expect(
      (await postMcp({ name: "x", url: "https://a.example.com" })).status,
    ).toBe(401);
    expect((await putToken("github", "tok")).status).toBe(401);
  });

  it("cross-origin mutating requests are rejected before anything is stored", async () => {
    const evil = { origin: "https://evil.example" };
    const fetchStub = jsonFetch(200, { login: "octo" });
    setFetchForTests(fetchStub);
    const responses = [
      await putConnection(
        request("PUT", { secret: SECRET }, evil),
        ctx("integration", "slack"),
      ),
      await deleteConnectionRoute(
        request("DELETE", undefined, evil),
        ctx("integration", "slack"),
      ),
      await postCustomMcp(
        request("POST", { name: "x", url: "https://a.example.com" }, evil),
      ),
      await putConnector(
        request("PUT", { token: "tok" }, { "sec-fetch-site": "cross-site" }),
        providerCtx("github"),
      ),
      await deleteConnectorRoute(
        request("DELETE", undefined, evil),
        providerCtx("github"),
      ),
    ];
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403, 403]);
    expect(fetchStub).not.toHaveBeenCalled();
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("the 61st write within a minute -> 429", async () => {
    for (let i = 0; i < 60; i += 1) {
      expect((await del("integration", "slack")).status, `write ${i}`).toBe(
        200,
      );
    }
    const res = await put("integration", "slack", { secret: SECRET });
    expect(res.status).toBe(429);
    expect(await rowsOf(userA)).toEqual([]);
    // Another user has their own budget.
    mocks.userId = userB;
    expect((await del("integration", "slack")).status).toBe(200);
  });
});

describe("unreadable secrets", () => {
  it('after changing AUTH_SECRET the list shows status "unreadable" and returns 200', async () => {
    process.env.AUTH_SECRET = "first-secret-for-connections-test";
    await put("integration", "slack", { secret: SECRET });
    await postMcp({ name: "No secret", url: "https://mcp.example.com" });

    process.env.AUTH_SECRET = "second-secret-for-connections-test";
    const body = await listBody();
    expect(
      body.connections.map((c) => [c.catalogId === "slack", c.status]),
    ).toEqual([
      [true, "unreadable"],
      [false, "connected"],
    ]);
  });

  it("PUT after unreadable replaces the secret and the status becomes connected", async () => {
    process.env.AUTH_SECRET = "first-secret-for-connections-test";
    await put("integration", "slack", { secret: SECRET });
    process.env.AUTH_SECRET = "second-secret-for-connections-test";
    expect((await listBody()).connections[0]?.status).toBe("unreadable");

    const res = await put("integration", "slack", { secret: "new-secret" });
    expect(res.status).toBe(200);
    expect((await res.json()).connection.status).toBe("connected");
    expect((await listBody()).connections[0]?.status).toBe("connected");
    expect(await rowsOf(userA)).toHaveLength(1);
  });

  it("a non-SecretUnreadable decrypt failure is not swallowed", async () => {
    await put("integration", "slack", { secret: SECRET });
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
});

describe("custom MCP", () => {
  const valid = { name: "My MCP", url: "https://mcp.example.com/sse" };

  it("custom MCP appears in the list with its generated id", async () => {
    const res = await postMcp({
      ...valid,
      headerName: "X-Api-Key",
      secret: SECRET,
    });
    expect(res.status).toBe(200);
    const { connection } = await res.json();
    expect(connection.kind).toBe("mcp");
    expect(connection.catalogId).toMatch(
      /^custom-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(connection.name).toBe("My MCP");
    expect(connection.config).toEqual({
      url: "https://mcp.example.com/sse",
      headerName: "X-Api-Key",
    });
    expect(connection.status).toBe("connected");
    expect((await listBody()).connections).toEqual([connection]);
    const [row] = await rowsOf(userA);
    expect(row?.secret_encrypted?.startsWith("v1.")).toBe(true);
  });

  it("stores no secret when none is given", async () => {
    const res = await postMcp(valid);
    expect(res.status).toBe(200);
    const { connection } = await res.json();
    expect(connection.config).toEqual({ url: valid.url });
    const [row] = await rowsOf(userA);
    expect(row?.secret_encrypted).toBeNull();
  });

  it("mcp-custom rejects http:// and URLs with embedded credentials", async () => {
    for (const url of [
      "http://mcp.example.com",
      "https://user:pass@mcp.example.com",
      "https://token@mcp.example.com",
      "https://mcp.example.com/#x",
      "ftp://mcp.example.com",
      "mcp.example.com",
    ]) {
      expect((await postMcp({ ...valid, url })).status, url).toBe(400);
    }
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("mcp-custom rejects private and loopback hosts", async () => {
    for (const url of [
      "https://localhost",
      "https://LOCALHOST:8443/x",
      "https://app.localhost",
      "https://127.0.0.1",
      "https://127.1.2.3",
      "https://2130706433",
      "https://10.0.0.5",
      "https://172.16.0.1",
      "https://172.31.255.1",
      "https://192.168.1.10",
      "https://169.254.169.254/latest",
      "https://0.0.0.0",
      "https://[::1]",
      "https://[::]",
      "https://[fd00::1]",
      "https://[fe80::1]",
      "https://[::ffff:127.0.0.1]",
      "https://printer.local",
      "https://intranet",
      // shared rule hardening (src/lib/plugins/rules.ts)
      "https://localhost..",
      "https://127.0.0.1..",
      "https://[::127.0.0.1]",
      "https://[64:ff9b::7f00:1]",
      "https://192.0.0.1",
      "https://198.18.0.1",
      "https://224.0.0.1",
      "https://240.0.0.1",
    ]) {
      expect((await postMcp({ ...valid, url })).status, url).toBe(400);
    }
    const refused = await postMcp({ ...valid, url: "https://localhost.." });
    expect((await refused.json()).error).toMatch(
      /must be a public https address/,
    );
    expect(
      (await postMcp({ ...valid, url: "https://172.32.0.1" })).status,
    ).toBe(200);
  });

  it("mcp-custom validates name, header name, secret and unknown keys", async () => {
    for (const body of [
      { ...valid, name: "" },
      { ...valid, name: "   " },
      { ...valid, name: "n".repeat(81) },
      { ...valid, name: "bad\u0000name" },
      { ...valid, headerName: "X Api Key", secret: SECRET },
      { ...valid, headerName: "X-Api-Key:", secret: SECRET },
      { ...valid, headerName: "h".repeat(65), secret: SECRET },
      { ...valid, headerName: "", secret: SECRET },
      { ...valid, headerName: "X-Api-Key" },
      { ...valid, secret: "" },
      { ...valid, secret: "x".repeat(4097) },
      { ...valid, kind: "integration" },
      { url: valid.url },
    ]) {
      expect((await postMcp(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("the 21st custom MCP connection -> 409", async () => {
    for (let i = 0; i < 20; i += 1) {
      expect((await postMcp({ ...valid, name: `MCP ${i}` })).status).toBe(200);
    }
    // Catalog MCP connections do not count towards the limit.
    expect((await put("mcp", "docs-search", { secret: SECRET })).status).toBe(
      200,
    );
    expect((await postMcp(valid)).status).toBe(409);
    expect(await rowsOf(userA)).toHaveLength(21);
  });

  it("a PUT on a custom MCP id works only for its owner", async () => {
    const { connection } = await (
      await postMcp({ ...valid, headerName: "X-Api-Key", secret: "old-secret" })
    ).json();
    const id: string = connection.catalogId;

    mocks.userId = userB;
    expect((await put("mcp", id, { secret: SECRET })).status).toBe(404);
    expect(await rowsOf(userB)).toEqual([]);
    expect((await del("mcp", id)).status).toBe(200);

    mocks.userId = userA;
    const [before] = await rowsOf(userA);
    const res = await put("mcp", id, { secret: SECRET });
    expect(res.status).toBe(200);
    const updated = (await res.json()).connection;
    expect(updated.name).toBe("My MCP");
    expect(updated.config).toEqual(connection.config);
    const [after] = await rowsOf(userA);
    expect(after?.secret_encrypted).not.toBe(before?.secret_encrypted);
    // The url of a custom MCP cannot be changed through the generic PUT.
    expect(
      (
        await put("mcp", id, {
          secret: SECRET,
          config: { baseUrl: "https://x.example.com" },
        })
      ).status,
    ).toBe(400);
    // A custom id under another kind is not a custom MCP.
    expect((await put("integration", id, { secret: SECRET })).status).toBe(404);
    // An unknown custom id -> 404.
    expect(
      (
        await put("mcp", "custom-00000000-0000-4000-8000-000000000000", {
          secret: SECRET,
        })
      ).status,
    ).toBe(404);
  });
});

describe("connectors api", () => {
  it("github token rejected by the service -> 400 and nothing stored", async () => {
    for (const status of [401, 403]) {
      setFetchForTests(jsonFetch(status, { message: "Bad credentials" }));
      const res = await putToken("github", SECRET);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toBe("GitHub rejected that token");
      expect(JSON.stringify(body)).not.toContain(SECRET);
      expect(JSON.stringify(body)).not.toContain("Bad credentials");
    }
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("github success stores login and the token only encrypted", async () => {
    const fetchStub = jsonFetch(200, { login: "octocat", id: 1 });
    setFetchForTests(fetchStub);
    const res = await putToken("github", SECRET);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(JSON.parse(text)).toEqual({
      connection: {
        kind: "connector",
        catalogId: "github",
        name: "GitHub",
        config: { login: "octocat" },
        status: "connected",
        updatedAt: expect.any(String),
      },
    });
    expect(String(fetchStub.mock.calls[0]?.[0])).toBe(
      "https://api.github.com/user",
    );
    const [row] = await getDb()
      .select()
      .from(plugin_connections)
      .where(
        and(
          eq(plugin_connections.user_id, userA),
          eq(plugin_connections.kind, "connector"),
        ),
      );
    expect(row?.secret_encrypted?.startsWith("v1.")).toBe(true);
    expect(row?.secret_encrypted).not.toContain(SECRET);
    expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(row?.config).toEqual({ login: "octocat" });
  });

  it("figma uses the figma host", async () => {
    const fetchStub = jsonFetch(200, { id: "123", handle: "Designer" });
    setFetchForTests(fetchStub);
    const res = await putToken("figma", SECRET);
    expect(res.status).toBe(200);
    expect((await res.json()).connection).toMatchObject({
      kind: "connector",
      catalogId: "figma",
      name: "Figma",
      config: { login: "Designer" },
    });
    expect(String(fetchStub.mock.calls[0]?.[0])).toBe(
      "https://api.figma.com/v1/me",
    );
  });

  it("upstream failures -> 502 with a readable message and no upstream body", async () => {
    setFetchForTests(jsonFetch(500, { message: "internal upstream detail" }));
    const res = await putToken("github", SECRET);
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text).error).toBe("Could not reach GitHub");
    expect(text).not.toContain("internal upstream detail");
    expect(text).not.toContain(SECRET);
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("validator times out after 10 s with a readable 502", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() =>
        AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
      );
    setFetchForTests(
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        init?.signal?.throwIfAborted();
        return new Response("{}");
      }),
    );
    const res = await putToken("figma", SECRET);
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toMatch(/Figma/);
    expect(body.error).toMatch(/10 s/);
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("validates the provider and the token body", async () => {
    const fetchStub = jsonFetch(200, { login: "octocat" });
    setFetchForTests(fetchStub);
    expect((await putToken("gitlab", SECRET)).status).toBe(400);
    expect((await putToken("GitHub", SECRET)).status).toBe(400);
    expect((await putToken("github", "")).status).toBe(400);
    expect((await putToken("github", "x".repeat(4097))).status).toBe(400);
    expect((await putToken("github", "tok en")).status).toBe(400);
    expect((await putToken("github", "tok\nen")).status).toBe(400);
    expect(
      (
        await putConnector(
          request("PUT", { token: SECRET, login: "spoof" }),
          providerCtx("github"),
        )
      ).status,
    ).toBe(400);
    expect(fetchStub).not.toHaveBeenCalled();
    expect(await rowsOf(userA)).toEqual([]);
  });

  it("a connector missing from the catalog -> 404 without calling the service", async () => {
    const dir = await import("node:fs/promises").then(async (fs) => {
      const os = await import("node:os");
      const path = await import("node:path");
      const target = await fs.mkdtemp(path.join(os.tmpdir(), "hpt-catalog-"));
      for (const kind of ["integration", "marketplace", "mcp", "skill"]) {
        await fs.copyFile(
          path.join(FIXTURE_DIR, `${kind}.json`),
          path.join(target, `${kind}.json`),
        );
      }
      await fs.writeFile(path.join(target, "connector.json"), "[]");
      return target;
    });
    setCatalogDirForTests(dir);
    const fetchStub = jsonFetch(200, { login: "octocat" });
    setFetchForTests(fetchStub);
    expect((await putToken("github", SECRET)).status).toBe(404);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("DELETE unlinks and is idempotent, user scoped", async () => {
    setFetchForTests(jsonFetch(200, { login: "octocat" }));
    await putToken("github", SECRET);
    mocks.userId = userB;
    expect(
      (await deleteConnectorRoute(request("DELETE"), providerCtx("github")))
        .status,
    ).toBe(200);
    expect(await rowsOf(userA)).toHaveLength(1);
    mocks.userId = userA;
    for (let i = 0; i < 2; i += 1) {
      const res = await deleteConnectorRoute(
        request("DELETE"),
        providerCtx("github"),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    }
    expect(await rowsOf(userA)).toEqual([]);
    expect(
      (await deleteConnectorRoute(request("DELETE"), providerCtx("bogus")))
        .status,
    ).toBe(400);
  });
});

describe("caching", () => {
  it("the list is per user: Cache-Control private, no-store", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});
