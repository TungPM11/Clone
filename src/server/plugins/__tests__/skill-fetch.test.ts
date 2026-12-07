import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  type CatalogEntry,
  FIXTURE_DIR,
  getCatalogEntry,
  setCatalogDirForTests,
} from "@/server/plugins/catalog";
import {
  fetchCatalogSkill,
  SKILL_FETCH_TIMEOUT_MS,
  SkillFetchError,
} from "@/server/plugins/skill-fetch";

const TEXT = "---\nname: frontend-design\ndescription: Fixture.\n---\n# Body\n";
const MAIN =
  "https://raw.githubusercontent.com/example/skills/main/skills/frontend-design/SKILL.md";
const MASTER =
  "https://raw.githubusercontent.com/example/skills/master/skills/frontend-design/SKILL.md";

type Call = { url: string; init: RequestInit | undefined };

function stub(respond: (url: string) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push({ url, init });
      return respond(url);
    },
  );
  return { fn: fn as unknown as typeof fetch, calls };
}

async function fetchError(promise: Promise<unknown>): Promise<SkillFetchError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SkillFetchError);
    return error as SkillFetchError;
  }
  throw new Error("expected a SkillFetchError");
}

function entry(): CatalogEntry {
  const found = getCatalogEntry("skill", "frontend-design");
  if (!found) {
    throw new Error("fixture entry missing");
  }
  return found;
}

const withSource = (source: string): CatalogEntry => ({
  ...entry(),
  skill: { author: "x", installs: "1", href: "https://skills.sh/x", source },
});

beforeAll(() => {
  setCatalogDirForTests(FIXTURE_DIR);
});

afterAll(() => {
  setCatalogDirForTests(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchCatalogSkill", () => {
  it("uses only raw.githubusercontent.com", async () => {
    const { fn, calls } = stub(() => new Response(TEXT, { status: 200 }));
    expect(await fetchCatalogSkill(entry(), fn)).toBe(TEXT);
    expect(calls.map((c) => c.url)).toEqual([MAIN]);
    for (const { url, init } of calls) {
      const parsed = new URL(url);
      expect(parsed.protocol).toBe("https:");
      expect(parsed.host).toBe("raw.githubusercontent.com");
      expect(init?.redirect).toBe("error");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.method ?? "GET").toBe("GET");
    }
  });

  it("falls back from main to master on a 404", async () => {
    const { fn, calls } = stub((url) =>
      url === MAIN
        ? new Response("Not Found", { status: 404 })
        : new Response(TEXT, { status: 200 }),
    );
    expect(await fetchCatalogSkill(entry(), fn)).toBe(TEXT);
    expect(calls.map((c) => c.url)).toEqual([MAIN, MASTER]);
    for (const { url } of calls) {
      expect(new URL(url).host).toBe("raw.githubusercontent.com");
    }
  });

  it("fails readably when both branches are missing, without echoing the body", async () => {
    const { fn, calls } = stub(
      () => new Response("UPSTREAM-SECRET-BODY", { status: 404 }),
    );
    const error = await fetchError(fetchCatalogSkill(entry(), fn));
    expect(calls).toHaveLength(2);
    expect(error.message).toBe(
      "Could not find this skill's SKILL.md on GitHub",
    );
    expect(error.message).not.toContain("UPSTREAM");
  });

  it.each([500, 301, 204, 403])(
    "only HTTP 200 is accepted (%i fails, no master retry)",
    async (status) => {
      const { fn, calls } = stub(
        () => new Response(status === 204 ? null : "x", { status }),
      );
      const error = await fetchError(fetchCatalogSkill(entry(), fn));
      expect(error.message).toBe("Could not download this skill from GitHub");
      expect(calls).toHaveLength(1);
    },
  );

  it("times out", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() =>
        AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
      );
    const fn = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      return new Response(TEXT);
    }) as unknown as typeof fetch;
    const error = await fetchError(fetchCatalogSkill(entry(), fn));
    expect(SKILL_FETCH_TIMEOUT_MS).toBe(10_000);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(error.message).toBe(
      "Could not download this skill from GitHub (timed out after 10 s)",
    );
  });

  it("times out while the body is still streaming", async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation(
      () => controller.signal,
    );
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new TextEncoder().encode("# slow\n"));
        controller.abort(new DOMException("timed out", "TimeoutError"));
      },
    });
    const { fn } = stub(() => new Response(body, { status: 200 }));
    const error = await fetchError(fetchCatalogSkill(entry(), fn));
    expect(error.message).toMatch(/timed out/);
  });

  it("rejects a response over 200 KB", async () => {
    const { fn } = stub(
      () => new Response("x".repeat(200 * 1024 + 1), { status: 200 }),
    );
    expect((await fetchError(fetchCatalogSkill(entry(), fn))).message).toBe(
      "The skill file on GitHub is larger than 200 KB",
    );

    // An endless body is cut at the cap rather than read forever.
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += 1;
        c.enqueue(new Uint8Array(16_384).fill(32));
      },
    });
    const { fn: endlessFn } = stub(() => new Response(endless));
    await fetchError(fetchCatalogSkill(entry(), endlessFn));
    expect(pulled).toBeLessThan(20);
  });

  it("rejects redirects", async () => {
    // fetch with redirect: "error" rejects with a TypeError on a 3xx.
    const fn = vi.fn(async () => {
      throw new TypeError("fetch failed: unexpected redirect");
    }) as unknown as typeof fetch;
    const error = await fetchError(fetchCatalogSkill(entry(), fn));
    expect(error.message).toBe("Could not download this skill from GitHub");
    expect(error.message).not.toContain("redirect");
  });

  it("rejects invalid UTF-8 or NUL in the downloaded file", async () => {
    const { fn } = stub(
      () => new Response(new Uint8Array([0x23, 0x20, 0xff]), { status: 200 }),
    );
    expect((await fetchError(fetchCatalogSkill(entry(), fn))).message).toBe(
      "The skill file on GitHub is not valid UTF-8 text",
    );
    const { fn: nulFn } = stub(() => new Response("# A\0", { status: 200 }));
    await fetchError(fetchCatalogSkill(entry(), nulFn));
  });

  it.each([
    "../x",
    "../x/y/z",
    "owner/repo/../secret",
    "owner/repo/a/../../b",
    "evil.com@owner/repo/x",
    "owner/repo/x?y=1",
    "owner/repo/x#frag",
    "https://evil.example/owner/repo/x",
    "//evil.example/repo/x",
    "owner\\repo\\x",
    "owner/repo/x\\y",
    "owner/repo",
    "owner/repo/",
    "owner//x",
    "owner/repo/x/",
    "owner/repo/x%2F..",
    "",
  ])("malformed source %j is rejected before any fetch", async (source) => {
    const { fn, calls } = stub(() => new Response(TEXT, { status: 200 }));
    const error = await fetchError(fetchCatalogSkill(withSource(source), fn));
    expect(error.message).toBe("This catalog skill has an invalid source");
    expect(calls).toHaveLength(0);
  });

  it("rejects an entry without skill metadata before any fetch", async () => {
    const { fn, calls } = stub(() => new Response(TEXT, { status: 200 }));
    const { skill: _omit, ...bare } = entry();
    await fetchError(fetchCatalogSkill(bare, fn));
    expect(calls).toHaveLength(0);
  });

  it("builds URLs for every real catalog skill on the fixed host", async () => {
    setCatalogDirForTests(null);
    try {
      const real = getCatalogEntry("skill", "vercel-react-best-practices");
      expect(real).not.toBeNull();
      const { fn, calls } = stub(() => new Response(TEXT, { status: 200 }));
      await fetchCatalogSkill(real as CatalogEntry, fn);
      expect(calls.map((c) => c.url)).toEqual([
        "https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/vercel-react-best-practices/SKILL.md",
      ]);
    } finally {
      setCatalogDirForTests(FIXTURE_DIR);
    }
  });
});
