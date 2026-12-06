import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CATALOG_KINDS,
  type CatalogKind,
  catalogTotals,
  FIXTURE_DIR,
  getCatalogEntry,
  isCatalogKind,
  listCatalog,
  logoFilePath,
  serviceKeyOf,
  setCatalogDirForTests,
} from "../catalog";

const KINDS: CatalogKind[] = [
  "integration",
  "marketplace",
  "mcp",
  "skill",
  "connector",
];

describe("catalog (fixtures)", () => {
  beforeEach(() => setCatalogDirForTests(FIXTURE_DIR));
  afterEach(() => setCatalogDirForTests(null));

  it("listCatalog paginates with offset/limit and reports total", () => {
    const page1 = listCatalog("integration", { offset: 0, limit: 2 });
    const page2 = listCatalog("integration", { offset: 2, limit: 2 });
    const beyond = listCatalog("integration", { offset: 10, limit: 2 });
    expect(page1.total).toBe(3);
    expect(page1.entries).toHaveLength(2);
    expect(page2.entries).toHaveLength(1);
    expect(page2.total).toBe(3);
    expect(beyond.entries).toEqual([]);
    expect(beyond.total).toBe(3);
  });

  it("featured entries come first", () => {
    const { entries } = listCatalog("integration", { offset: 0, limit: 10 });
    expect(entries.map((e) => e.id)).toEqual(["slack", "amazon-s3", "stripe"]);
    expect(entries[0]?.featured).toBe(true);
  });

  it("ids are unique per kind", () => {
    for (const kind of KINDS) {
      const { entries } = listCatalog(kind, { offset: 0, limit: 1000 });
      expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
      for (const entry of entries) {
        expect(entry.kind).toBe(kind);
      }
    }
  });

  it("getCatalogEntry returns null for unknown id", () => {
    expect(getCatalogEntry("integration", "nope")).toBeNull();
    expect(getCatalogEntry("integration", "slack")?.name).toBe("Slack");
    expect(getCatalogEntry("skill", "code-review")?.skill?.author).toBe(
      "example",
    );
  });

  it("serviceKeyOf normalizes names", () => {
    expect(serviceKeyOf("Amazon S3 - Object storage")).toBe(
      "amazons3objectstorage",
    );
    expect(serviceKeyOf("  Slack! ")).toBe("slack");
  });

  it("every logo path in the fixtures exists under the fixture logo dir", () => {
    let checked = 0;
    for (const kind of KINDS) {
      const { entries } = listCatalog(kind, { offset: 0, limit: 1000 });
      for (const entry of entries) {
        for (const path of [entry.logo.light, entry.logo.dark]) {
          if (path === null) {
            continue;
          }
          checked += 1;
          expect(existsSync(logoFilePath(FIXTURE_DIR, path)), path).toBe(true);
        }
      }
    }
    expect(checked).toBe(4);
  });

  it("catalogTotals counts every kind", () => {
    expect(catalogTotals()).toEqual({
      integration: 3,
      marketplace: 2,
      mcp: 2,
      skill: 2,
      connector: 2,
    });
  });
});

describe("catalog (default directory)", () => {
  afterEach(() => setCatalogDirForTests(null));

  it("throws a clear error when a catalog file is missing", () => {
    setCatalogDirForTests("C:/definitely/not/here");
    expect(() => listCatalog("mcp", { offset: 0, limit: 1 })).toThrow(
      /Catalog file not found: .*mcp.json. Run the catalog capture/,
    );
  });
});

describe("logoFilePath", () => {
  const valid = "/plugin-logos/mcp/a-b.light.svg";

  it("maps fixture dirs to <dir>/logos and the default dir to public/plugin-logos", () => {
    expect(logoFilePath(FIXTURE_DIR, valid)).toBe(
      resolve(FIXTURE_DIR, "logos/mcp/a-b.light.svg"),
    );
    const defaultDir = resolve(FIXTURE_DIR, "..");
    expect(logoFilePath(defaultDir, valid)).toBe(
      resolve(defaultDir, "../../../public/plugin-logos/mcp/a-b.light.svg"),
    );
  });

  it.each([
    "/plugin-logos/integration/../../secret.light.svg",
    "/plugin-logos/integration/..\\..\\..\\secret.txt",
    "/plugin-logos/integration/..\\x.light.svg",
    "/plugin-logos/integration/a\\b.light.svg",
    "/etc/passwd",
    "C:/Windows/win.ini",
    "C:\\secret.txt",
    "/plugin-logos/C:/x.light.svg",
    "/plugin-logos/mcp/%2e%2e/x.light.svg",
    "/plugin-logos/mcp/%2e%2e%2fx.light.svg",
    "/plugin-logos/mcp/A.light.svg",
    "/plugin-logos/other/a.light.svg",
    "/plugin-logos/mcp/a.svg",
    "/plugin-logos/mcp/a.light.svg\u0000.png",
    "/plugin-logos/mcp/sub/a.light.svg",
    "plugin-logos/mcp/a.light.svg",
    "",
  ])("rejects %j", (bad) => {
    expect(() => logoFilePath(FIXTURE_DIR, bad)).toThrow(
      /Invalid plugin logo path/,
    );
  });
});

describe("kind and id validation", () => {
  beforeEach(() => setCatalogDirForTests(FIXTURE_DIR));
  afterEach(() => setCatalogDirForTests(null));

  it("isCatalogKind accepts only the five kinds", () => {
    for (const kind of KINDS) {
      expect(isCatalogKind(kind)).toBe(true);
    }
    for (const bad of ["", "../mcp", "Mcp", "mcp.json", null, undefined, 3]) {
      expect(isCatalogKind(bad)).toBe(false);
    }
    expect(CATALOG_KINDS).toEqual(KINDS);
  });

  it("listCatalog and getCatalogEntry throw on an unknown kind", () => {
    const bad = "../fixtures/mcp" as CatalogKind;
    expect(() => listCatalog(bad, { offset: 0, limit: 1 })).toThrow(
      /Unknown catalog kind/,
    );
    expect(() => getCatalogEntry(bad, "x")).toThrow(/Unknown catalog kind/);
    expect(() =>
      getCatalogEntry("integration", 5 as unknown as string),
    ).toThrow(/id must be a string/);
  });

  it("rejects entries whose logo path is unsafe", () => {
    const dir = mkdtempSync(join(tmpdir(), "catalog-"));
    try {
      for (const kind of KINDS) {
        writeFileSync(join(dir, `${kind}.json`), "[]");
      }
      writeFileSync(
        join(dir, "mcp.json"),
        JSON.stringify([
          {
            id: "x",
            kind: "mcp",
            name: "X",
            description: "",
            serviceKey: "x",
            featured: false,
            logo: {
              light: "/plugin-logos/mcp/..\\..\\y.light.svg",
              dark: null,
            },
          },
        ]),
      );
      setCatalogDirForTests(dir);
      expect(() => listCatalog("mcp", { offset: 0, limit: 1 })).toThrow(
        /mcp.json entry 0: logo.light/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
