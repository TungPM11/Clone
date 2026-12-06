import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type CatalogKind,
  catalogTotals,
  FIXTURE_DIR,
  getCatalogEntry,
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
      /Catalog file not found: .*mcp\.json\. Run the catalog capture/,
    );
  });

  it("logoFilePath maps public paths to the default public dir", () => {
    setCatalogDirForTests(null);
    expect(logoFilePath("C:/x", "/plugin-logos/mcp/a.light.svg")).toMatch(
      /x[\\/]logos[\\/]mcp[\\/]a\.light\.svg$/,
    );
    expect(() => logoFilePath("C:/x", "/plugin-logos/../secret")).toThrow();
  });
});
