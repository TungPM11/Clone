import { eq } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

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
  PATCH as patchRoute,
} from "@/app/api/plugins/skills/[id]/route";
import { POST as catalogRoute } from "@/app/api/plugins/skills/catalog/[catalogId]/route";
import { POST as importRoute } from "@/app/api/plugins/skills/import/route";
import {
  POST as createRoute,
  GET as listRoute,
} from "@/app/api/plugins/skills/route";
import { getDb } from "@/server/db/connection";
import * as store from "@/server/db/queries/plugins-store";
import { skills } from "@/server/db/schema";
import { FIXTURE_DIR, setCatalogDirForTests } from "@/server/plugins/catalog";
import {
  PLUGIN_WRITE_LIMIT,
  resetPluginWriteLimitForTests,
} from "@/server/plugins/rate-limit";
import { setSkillFetchForTests } from "@/server/plugins/skill-fetch";
import * as zipModule from "@/server/plugins/skill-zip";
import { createTestUser, resetDb } from "@/test/db";

const ORIGIN = "http://localhost";
const CONTENT = "---\nname: my-skill\ndescription: Does things.\n---\n# Body\n";
const FETCHED =
  "---\nname: frontend-design\ndescription: Design polished interfaces.\n---\n# Frontend Design\nUNIQUE-FETCHED-BODY\n";

const jsonRequest = (
  path: string,
  method: string,
  body?: unknown,
  headers = {},
) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const catalogCtx = (catalogId: string) => ({
  params: Promise.resolve({ catalogId }),
});

const list = () => listRoute(new Request(`${ORIGIN}/api/plugins/skills`));
const create = (body: unknown, headers = {}) =>
  createRoute(jsonRequest("/api/plugins/skills", "POST", body, headers));
const patch = (id: string, body: unknown, headers = {}) =>
  patchRoute(
    jsonRequest("/api/plugins/skills/x", "PATCH", body, headers),
    idCtx(id),
  );
const del = (id: string, headers = {}) =>
  deleteRoute(
    jsonRequest("/api/plugins/skills/x", "DELETE", undefined, headers),
    idCtx(id),
  );
const connect = (catalogId: string, headers = {}) =>
  catalogRoute(
    jsonRequest(
      `/api/plugins/skills/catalog/${catalogId}`,
      "POST",
      undefined,
      headers,
    ),
    catalogCtx(catalogId),
  );

function uploadRequest(form: FormData, headers = {}): Request {
  return new Request(`${ORIGIN}/api/plugins/skills/import`, {
    method: "POST",
    headers,
    body: form,
  });
}
const fileForm = (bytes: Uint8Array, name = "skill.zip") => {
  const form = new FormData();
  form.append(
    "file",
    new File([bytes.slice()], name, { type: "application/zip" }),
  );
  return form;
};
const upload = (form: FormData, headers = {}) =>
  importRoute(uploadRequest(form, headers));

const validZip = () =>
  zipSync({
    "my-skill/SKILL.md": strToU8(CONTENT),
    "my-skill/x.txt": strToU8("x"),
  });

type PublicSkill = {
  id: string;
  slug: string;
  name: string;
  description: string;
  source: string;
  catalogId: string | null;
  enabled: boolean;
  contentChars: number;
  updatedAt: string;
};

async function listBody(): Promise<{ skills: PublicSkill[] }> {
  const res = await list();
  expect(res.status).toBe(200);
  return res.json();
}

async function created(body: unknown): Promise<PublicSkill> {
  const res = await create(body);
  expect(res.status).toBe(200);
  return (await res.json()).skill;
}

const rowsOf = (userId: string) =>
  getDb().select().from(skills).where(eq(skills.user_id, userId));

let userA: string;
let userB: string;
let fetchCalls: string[];
let fetchResponse: () => Response | Promise<Response>;

beforeAll(() => {
  setCatalogDirForTests(FIXTURE_DIR);
});

afterAll(() => {
  setCatalogDirForTests(null);
  setSkillFetchForTests(null);
});

beforeEach(async () => {
  await resetDb();
  userA = await createTestUser();
  userB = await createTestUser();
  mocks.userId = userA;
  resetPluginWriteLimitForTests();
  fetchCalls = [];
  fetchResponse = () => new Response(FETCHED, { status: 200 });
  setSkillFetchForTests((async (input: string | URL | Request) => {
    fetchCalls.push(String(input));
    return fetchResponse();
  }) as typeof fetch);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("skills api", () => {
  it("create then list shows no content", async () => {
    const skill = await created({
      name: "My Skill",
      description: "Does things.",
      content: CONTENT,
    });
    expect(skill).toEqual({
      id: expect.any(String),
      slug: "my-skill",
      name: "My Skill",
      description: "Does things.",
      source: "custom",
      catalogId: null,
      enabled: true,
      contentChars: CONTENT.length,
      updatedAt: expect.any(String),
    });

    const res = await list();
    const text = await res.text();
    expect(text).not.toContain("# Body");
    const { skills: listed } = JSON.parse(text);
    expect(listed).toEqual([skill]);
    for (const s of listed) {
      expect(Object.keys(s).sort()).toEqual([
        "catalogId",
        "contentChars",
        "description",
        "enabled",
        "id",
        "name",
        "slug",
        "source",
        "updatedAt",
      ]);
      expect(s).not.toHaveProperty("content");
      expect(Number.isNaN(Date.parse(s.updatedAt))).toBe(false);
    }
    const [row] = await rowsOf(userA);
    expect(row?.content).toBe(CONTENT);
  });

  it("create strips control characters, allows an empty description, and validates the body", async () => {
    const skill = await created({
      name: "  Na\u0007me​ ",
      description: "",
      content: "x",
    });
    expect(skill.name).toBe("Name");
    expect(skill.description).toBe("");

    for (const body of [
      { name: "", description: "", content: "x" },
      { name: "\u0007", description: "", content: "x" },
      { name: "n".repeat(161), description: "", content: "x" },
      { name: "n", description: "d".repeat(1001), content: "x" },
      { name: "n", description: "", content: "" },
      { name: "n", description: "", content: "a\0b" },
      { name: "n", description: "", content: "a\uD800b" },
      { name: "n", description: "", content: "x", extra: 1 },
      { name: "n", content: "x" },
      { name: 1, description: "", content: "x" },
      [],
      null,
    ]) {
      expect((await create(body)).status).toBe(400);
    }
    expect(await rowsOf(userA)).toHaveLength(1);
  });

  it("content over 100 KB -> 400", async () => {
    const res = await create({
      name: "big",
      description: "",
      content: `SECRET-CONTENT-${"x".repeat(102_400)}`,
    });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain("SECRET-CONTENT");

    // 100 KB counts UTF-8 bytes: 34 134 three-byte characters are > 102 400 bytes.
    expect(
      (
        await create({
          name: "wide",
          description: "",
          content: "€".repeat(34_134),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await create({
          name: "edge",
          description: "",
          content: "x".repeat(102_400),
        })
      ).status,
    ).toBe(200);
    expect(await rowsOf(userA)).toHaveLength(1);
  });

  it("51st skill -> 409", async () => {
    await getDb()
      .insert(skills)
      .values(
        Array.from({ length: 50 }, (_, i) => ({
          user_id: userA,
          slug: `s-${i}`,
          name: `S ${i}`,
          description: "",
          content: "x",
          source: "custom" as const,
        })),
      );
    const res = await create({
      name: "one more",
      description: "",
      content: "x",
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("You can keep up to 50 skills");
    expect((await upload(fileForm(validZip()))).status).toBe(409);
    expect((await connect("frontend-design")).status).toBe(409);
    expect(fetchCalls).toHaveLength(0);
    expect(await store.countSkills(userA)).toBe(50);

    mocks.userId = userB;
    expect(
      (await create({ name: "one more", description: "", content: "x" }))
        .status,
    ).toBe(200);
  });

  it("slug collisions get -2 for the same user while another user can use the same slug", async () => {
    const body = { name: "Same Name", description: "", content: "x" };
    expect((await created(body)).slug).toBe("same-name");
    expect((await created(body)).slug).toBe("same-name-2");
    expect((await created(body)).slug).toBe("same-name-3");
    expect((await created({ ...body, name: "!!!" })).slug).toBe("skill");

    const long = { ...body, name: "a".repeat(100) };
    expect((await created(long)).slug).toBe("a".repeat(80));
    const second = await created(long);
    expect(second.slug).toBe(`${"a".repeat(78)}-2`);

    mocks.userId = userB;
    expect((await created(body)).slug).toBe("same-name");
  });

  it("gives up with 409 after 20 slug attempts", async () => {
    await getDb()
      .insert(skills)
      .values(
        Array.from({ length: 20 }, (_, i) => ({
          user_id: userA,
          slug: i === 0 ? "busy" : `busy-${i + 1}`,
          name: "Busy",
          description: "",
          content: "x",
          source: "custom" as const,
        })),
      );
    const insert = vi.spyOn(store, "insertSkill");
    const res = await create({ name: "Busy", description: "", content: "x" });
    expect(res.status).toBe(409);
    expect(insert).toHaveBeenCalledTimes(20);
  });

  it("user isolation on PATCH/DELETE/enabled (RF 2)", async () => {
    const skill = await created({
      name: "Mine",
      description: "",
      content: CONTENT,
    });

    mocks.userId = userB;
    expect((await listBody()).skills).toEqual([]);
    const res = await patch(skill.id, { enabled: false });
    expect(res.status).toBe(404);
    const gone = await del(skill.id);
    expect(gone.status).toBe(200);
    expect(await gone.json()).toEqual({ ok: true });

    mocks.userId = userA;
    const [row] = await rowsOf(userA);
    expect(row?.enabled).toBe(true);
    expect((await listBody()).skills).toHaveLength(1);
  });

  it("PATCH toggles enabled and DELETE is idempotent", async () => {
    const skill = await created({
      name: "Toggle",
      description: "",
      content: "x",
    });
    const res = await patch(skill.id, { enabled: false });
    expect(res.status).toBe(200);
    const { skill: patched } = await res.json();
    expect(patched).toMatchObject({ id: skill.id, enabled: false });
    expect(patched).not.toHaveProperty("content");
    expect((await listBody()).skills[0]?.enabled).toBe(false);

    for (const body of [
      {},
      { enabled: "no" },
      { enabled: true, extra: 1 },
      null,
    ]) {
      expect((await patch(skill.id, body)).status).toBe(400);
    }
    expect(
      (await patch("00000000-0000-4000-8000-000000000000", { enabled: true }))
        .status,
    ).toBe(404);

    for (let i = 0; i < 2; i++) {
      const gone = await del(skill.id);
      expect(gone.status).toBe(200);
      expect(await gone.json()).toEqual({ ok: true });
    }
    expect(await rowsOf(userA)).toHaveLength(0);
  });

  it.each([
    "not-a-uuid",
    "1",
    "' OR 1=1 --",
    "00000000-0000-0000-0000-00000000000g",
  ])("bad UUID %j -> 400 before DB access", async (id) => {
    const enable = vi.spyOn(store, "setSkillEnabled");
    const remove = vi.spyOn(store, "deleteSkill");
    expect((await patch(id, { enabled: true })).status).toBe(400);
    expect((await del(id)).status).toBe(400);
    expect(enable).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('catalog connect stores the fetched text and sets source "catalog"', async () => {
    const res = await connect("frontend-design");
    expect(res.status).toBe(200);
    const { skill } = await res.json();
    expect(skill).toMatchObject({
      slug: "frontend-design",
      name: "frontend-design",
      description: "Design polished interfaces.",
      source: "catalog",
      catalogId: "frontend-design",
      enabled: true,
      contentChars: FETCHED.length,
    });
    expect(fetchCalls).toEqual([
      "https://raw.githubusercontent.com/example/skills/main/skills/frontend-design/SKILL.md",
    ]);
    const [row] = await rowsOf(userA);
    expect(row?.content).toBe(FETCHED);
    expect(row?.catalog_id).toBe("frontend-design");
    expect(row?.source).toBe("catalog");

    const again = await connect("frontend-design");
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("Already connected");
    expect(fetchCalls).toHaveLength(1);

    // Another user connects the same catalog skill independently.
    mocks.userId = userB;
    expect((await connect("frontend-design")).status).toBe(200);
  });

  it("catalog connect: unknown entry -> 404, invalid id -> 400, no fetch", async () => {
    expect((await connect("does-not-exist")).status).toBe(404);
    for (const id of ["../x", "UPPER", "a/b", ""]) {
      expect((await connect(id)).status).toBe(400);
    }
    expect(fetchCalls).toHaveLength(0);
  });

  it("fetch failure -> 502 and nothing stored", async () => {
    fetchResponse = () => new Response("UPSTREAM-ERROR-PAGE", { status: 500 });
    const res = await connect("frontend-design");
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text).error).toBe(
      "Could not download this skill from GitHub",
    );
    expect(text).not.toContain("UPSTREAM");
    expect(await rowsOf(userA)).toHaveLength(0);

    fetchResponse = () => {
      throw new TypeError("network down");
    };
    expect((await connect("frontend-design")).status).toBe(502);

    // Downloaded but unusable: over 100 KB, or no name.
    fetchResponse = () =>
      new Response(`# Big\n${"x".repeat(150_000)}`, { status: 200 });
    expect((await connect("frontend-design")).status).toBe(502);
    fetchResponse = () => new Response("no heading at all", { status: 200 });
    expect((await connect("frontend-design")).status).toBe(502);
    expect(await rowsOf(userA)).toHaveLength(0);
  });

  it("import: a valid zip works", async () => {
    const res = await upload(fileForm(validZip()));
    expect(res.status).toBe(200);
    const { skill } = await res.json();
    expect(skill).toMatchObject({
      slug: "my-skill",
      name: "my-skill",
      description: "Does things.",
      source: "zip",
      catalogId: null,
      enabled: true,
    });
    const [row] = await rowsOf(userA);
    expect(row?.content).toBe(CONTENT);

    // The extension is advisory: the content decides.
    expect((await upload(fileForm(validZip(), "skill.bin"))).status).toBe(200);
  });

  it("import: a heading built to backtrack (ReDoS) is handled fast", async () => {
    const attack = zipSync({
      "SKILL.md": strToU8(`# a${" ".repeat(102_000)}x`),
    });
    expect(attack.length).toBeLessThan(2_000);
    const started = performance.now();
    const res = await upload(fileForm(attack));
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(res.status).toBe(200);
    expect((await res.json()).skill.name).toBe("a");
  });

  it("import: a >1 MiB upload is rejected before reading", async () => {
    const extract = vi.spyOn(zipModule, "extractSkillFromZip");

    // Declared Content-Length over the cap: the body is never pulled.
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          pulled += 1;
          c.enqueue(new Uint8Array(65_536));
        },
      },
      { highWaterMark: 0 },
    );
    const declared = await importRoute(
      new Request(`${ORIGIN}/api/plugins/skills/import`, {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data; boundary=x",
          "content-length": String(3 * 1024 * 1024),
        },
        body,
        duplex: "half",
      } as RequestInit),
    );
    expect(declared.status).toBe(413);
    expect(pulled).toBe(0);

    // No Content-Length: reading stops at the cap.
    let streamed = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        streamed += 1;
        c.enqueue(new Uint8Array(65_536));
      },
    });
    const chunked = await importRoute(
      new Request(`${ORIGIN}/api/plugins/skills/import`, {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        body: endless,
        duplex: "half",
      } as RequestInit),
    );
    expect(chunked.status).toBe(413);
    expect(streamed).toBeLessThan(25);

    // A file just over 1 MiB inside a small request: refused by file.size.
    const res = await upload(fileForm(new Uint8Array(1_048_577)));
    expect(res.status).toBe(413);
    expect((await res.json()).error).toBe("The ZIP file is larger than 1 MB");
    expect(extract).not.toHaveBeenCalled();
    expect(await rowsOf(userA)).toHaveLength(0);
  });

  it("import: a second file field or other fields are rejected", async () => {
    const two = fileForm(validZip());
    two.append("file", new File([validZip()], "b.zip"));
    expect((await upload(two)).status).toBe(400);

    const other = fileForm(validZip());
    other.append("other", new File([validZip()], "c.zip"));
    expect((await upload(other)).status).toBe(400);

    const text = new FormData();
    text.append("file", "not a file");
    expect((await upload(text)).status).toBe(400);

    expect((await upload(new FormData())).status).toBe(400);

    const notMultipart = await importRoute(
      jsonRequest("/api/plugins/skills/import", "POST", { file: "x" }),
    );
    expect(notMultipart.status).toBe(400);
    expect(await rowsOf(userA)).toHaveLength(0);
  });

  it("import: non-zip bytes -> 400 and bad zips give readable errors", async () => {
    const res = await upload(fileForm(strToU8("# not a zip"), "skill.zip"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("The file is not a valid ZIP");

    const none = await upload(fileForm(zipSync({ "README.md": strToU8("x") })));
    expect(none.status).toBe(400);
    expect((await none.json()).error).toBe("The ZIP has no SKILL.md file");

    const nameless = await upload(
      fileForm(zipSync({ "SKILL.md": strToU8("just text, no heading") })),
    );
    expect(nameless.status).toBe(400);
    expect(await rowsOf(userA)).toHaveLength(0);
  });

  it("unauthenticated -> 401 first", async () => {
    mocks.userId = "";
    expect((await list()).status).toBe(401);
    expect((await create(null)).status).toBe(401);
    expect((await patch("bad", null)).status).toBe(401);
    expect((await del("bad")).status).toBe(401);
    expect((await connect("../bad")).status).toBe(401);
    expect((await upload(new FormData())).status).toBe(401);
    expect(fetchCalls).toHaveLength(0);
  });

  it("cross-origin mutating requests are rejected", async () => {
    const evil = { origin: "http://evil.test" };
    const skill = await created({
      name: "Keep",
      description: "",
      content: "x",
    });
    expect(
      (await create({ name: "x", description: "", content: "x" }, evil)).status,
    ).toBe(403);
    expect((await patch(skill.id, { enabled: false }, evil)).status).toBe(403);
    expect((await del(skill.id, evil)).status).toBe(403);
    expect((await connect("frontend-design", evil)).status).toBe(403);
    expect((await upload(fileForm(validZip()), evil)).status).toBe(403);
    expect(fetchCalls).toHaveLength(0);
    const rows = await rowsOf(userA);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.enabled).toBe(true);
  });

  it("rate limit applies to every write", async () => {
    const skill = await created({ name: "R", description: "", content: "x" });
    for (let i = 1; i < PLUGIN_WRITE_LIMIT; i++) {
      expect((await patch(skill.id, { enabled: i % 2 === 0 })).status).toBe(
        200,
      );
    }
    expect(
      (await create({ name: "x", description: "", content: "x" })).status,
    ).toBe(429);
    expect((await patch(skill.id, { enabled: true })).status).toBe(429);
    expect((await del(skill.id)).status).toBe(429);
    expect((await connect("frontend-design")).status).toBe(429);
    expect((await upload(fileForm(validZip()))).status).toBe(429);
    expect((await list()).status).toBe(200);
    expect(fetchCalls).toHaveLength(0);
  });

  it("a DB failure yields a plain message without the content", async () => {
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.spyOn(store, "insertSkill").mockImplementation(async (_u, input) => {
      throw new Error(`insert failed: params ${input.content}`);
    });
    const res = await create({
      name: "boom",
      description: "",
      content: "SECRET-CONTENT-BODY",
    });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("SECRET-CONTENT");
    expect(JSON.stringify(errors.mock.calls)).not.toContain("SECRET-CONTENT");
  });
});

describe("caching", () => {
  it("the list is per user: Cache-Control private, no-store", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});
