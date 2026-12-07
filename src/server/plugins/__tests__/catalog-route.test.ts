import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authed: true }));

// next-auth cannot load under vitest; requireUserId is mocked below anyway.
vi.mock("@/server/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/http/request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/http/request")>();
  const { unauthorizedError } = await import("@/server/http/errors");
  return {
    ...actual,
    requireUserId: vi.fn(async () => {
      if (!mocks.authed) {
        throw unauthorizedError();
      }
      return "user-1";
    }),
    assertSameOrigin: vi.fn(),
  };
});

import { GET } from "@/app/api/plugins/catalog/route";
import { FIXTURE_DIR, setCatalogDirForTests } from "@/server/plugins/catalog";
import nextConfig from "../../../../next.config";

const get = (query: string) =>
  GET(new Request(`http://localhost/api/plugins/catalog${query}`));

describe("GET /api/plugins/catalog", () => {
  beforeEach(() => {
    mocks.authed = true;
    setCatalogDirForTests(FIXTURE_DIR);
  });
  afterEach(() => setCatalogDirForTests(null));

  it("returns a page and the total", async () => {
    const res = await get("?kind=integration&offset=1&limit=1");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["entries", "total"]);
    expect(body.total).toBe(3);
    expect(body.entries).toHaveLength(1);
  });

  it("defaults to offset 0 and limit 50", async () => {
    const body = await (await get("?kind=integration")).json();
    expect(body.entries).toHaveLength(3);
    expect(body.total).toBe(3);
  });

  it("limit 101 -> 400, limit 100 ok", async () => {
    expect((await get("?kind=integration&limit=101")).status).toBe(400);
    expect((await get("?kind=integration&limit=100")).status).toBe(200);
  });

  it("limit 0 -> 400", async () => {
    expect((await get("?kind=integration&limit=0")).status).toBe(400);
  });

  it("unknown kind -> 400", async () => {
    expect((await get("?kind=bogus")).status).toBe(400);
    expect((await get("")).status).toBe(400);
  });

  it("rejects kind injection strings", async () => {
    for (const kind of [
      "../../x",
      "integration/..",
      "",
      "integration%00",
      "__proto__",
    ]) {
      const res = await get(`?kind=${encodeURIComponent(kind)}`);
      expect(res.status, kind).toBe(400);
    }
    expect((await get("?kind=a&kind=b")).status).toBe(400);
    expect((await get("?kind=integration&kind=mcp")).status).toBe(400);
  });

  it("parses offset and limit strictly", async () => {
    for (const q of [
      "offset=10abc",
      "offset=1.5",
      "offset=",
      "offset=-1",
      "offset=%201",
      "offset=1e1",
      "offset=0x10",
      "offset=+1",
      "limit=10abc",
      "limit=1.5",
      "limit=",
      "limit=-5",
      "limit=1&limit=2",
      "offset=99999999999999999999",
    ]) {
      const res = await get(`?kind=integration&${q}`);
      expect(res.status, q).toBe(400);
    }
  });

  it("unauthenticated -> 401", async () => {
    mocks.authed = false;
    expect((await get("?kind=integration")).status).toBe(401);
  });

  it("offset beyond total returns an empty page", async () => {
    const res = await get("?kind=integration&offset=500");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ entries: [], total: 3 });
  });

  it("serves the real catalog by default", async () => {
    setCatalogDirForTests(null);
    const res = await get("?kind=integration&offset=0&limit=100");
    const body = await res.json();
    expect(body.entries).toHaveLength(100);
    expect(body.total).toBe(1348);
  });
});

describe("next.config", () => {
  it("serves logos with nosniff, a locked-down CSP and a one-day cache", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules).toHaveLength(1);
    expect(rules[0]).toEqual({
      source: "/plugin-logos/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        {
          key: "Content-Security-Policy",
          value: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        },
        {
          key: "Cache-Control",
          value: "public, max-age=86400, stale-while-revalidate=604800",
        },
      ],
    });
  });

  it("traces the catalog json files into the production build", () => {
    const include = ["./src/data/plugins/*.json"];
    expect(nextConfig.outputFileTracingIncludes).toEqual({
      "/api/plugins/**": include,
      "/plugins": include,
    });
  });

  it("the tracing keys cover every route that reads the catalog", async () => {
    // Same matcher and options as next/dist/build/collect-build-traces.js.
    const { default: picomatch } = await import(
      // @ts-expect-error: Next's vendored copy ships without types
      "next/dist/compiled/picomatch"
    );
    const keys = Object.keys(nextConfig.outputFileTracingIncludes ?? {});
    for (const route of [
      "/plugins",
      "/api/plugins/catalog",
      "/api/plugins/connections/[kind]/[catalogId]",
      "/api/plugins/connectors/[provider]",
      "/api/plugins/skills/catalog/[catalogId]",
    ]) {
      expect(
        keys.some((key) =>
          picomatch(key, { dot: true, contains: true })(route),
        ),
        route,
      ).toBe(true);
    }
  });

  it("builds into NEXT_DIST_DIR when set (isolated builds), .next otherwise", async () => {
    expect(nextConfig.distDir).toBe(process.env.NEXT_DIST_DIR || ".next");
    vi.stubEnv("NEXT_DIST_DIR", ".next-build");
    vi.resetModules();
    try {
      const { default: isolated } = await import("../../../../next.config");
      expect(isolated.distDir).toBe(".next-build");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
