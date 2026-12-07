import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
import { sanitizeSvg } from "../svg";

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

  function withCatalog(kind: CatalogKind, items: unknown[], run: () => void) {
    const dir = mkdtempSync(join(tmpdir(), "catalog-"));
    try {
      for (const k of KINDS) {
        writeFileSync(join(dir, `${k}.json`), "[]");
      }
      writeFileSync(join(dir, `${kind}.json`), JSON.stringify(items));
      setCatalogDirForTests(dir);
      run();
    } finally {
      setCatalogDirForTests(null);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const mcpEntry = (id: string) => ({
    id,
    kind: "mcp",
    name: id,
    description: "",
    serviceKey: id,
    featured: false,
    logo: { light: null, dark: null },
  });

  const skillEntry = (href: string) => ({
    ...mcpEntry("s"),
    kind: "skill",
    skill: { author: "a", installs: "1K", href, source: "a/b" },
  });

  it("rejects a catalog file with a duplicate id", () => {
    withCatalog("mcp", [mcpEntry("x"), mcpEntry("y"), mcpEntry("x")], () => {
      expect(() => listCatalog("mcp", { offset: 0, limit: 1 })).toThrow(
        /mcp.json entry 2: duplicate id "x"/,
      );
    });
  });

  it.each([
    "http://skills.sh/a/b/c",
    "javascript:alert(1)",
    "//skills.sh/a",
    "not a url",
  ])("rejects a skill href that is not https (%s)", (href) => {
    withCatalog("skill", [skillEntry(href)], () => {
      expect(() => listCatalog("skill", { offset: 0, limit: 1 })).toThrow(
        /skill.json entry 0: skill.href/,
      );
    });
  });

  it("returns frozen entries: callers cannot change the cache", () => {
    setCatalogDirForTests(FIXTURE_DIR);
    const [entry] = listCatalog("skill", { offset: 0, limit: 1 }).entries;
    if (!entry) {
      throw new Error("fixture skill missing");
    }
    const name = entry.name;
    expect(Object.isFrozen(entry)).toBe(true);
    expect(Object.isFrozen(entry.logo)).toBe(true);
    expect(Object.isFrozen(entry.skill)).toBe(true);
    expect(() => {
      (entry as { name: string }).name = "changed";
    }).toThrow(TypeError);
    expect(() => {
      (entry.logo as { light: string | null }).light = "/x";
    }).toThrow(TypeError);
    expect(getCatalogEntry("skill", entry.id)?.name).toBe(name);
    setCatalogDirForTests(null);
  });
});

describe("catalog (real data, default directory)", () => {
  const DATA_DIR = resolve(FIXTURE_DIR, "..");
  beforeEach(() => setCatalogDirForTests(null));
  afterEach(() => setCatalogDirForTests(null));

  function all(kind: CatalogKind) {
    return listCatalog(kind, { offset: 0, limit: 100_000 }).entries;
  }

  function everyEntry() {
    return KINDS.flatMap((kind) => all(kind));
  }

  it("integration has 1348 unique entries and the first five are Slack, GitHub, Notion, Linear, Microsoft (featured)", () => {
    const entries = all("integration");
    expect(entries).toHaveLength(1348);
    expect(entries.slice(0, 5).map((e) => e.name)).toEqual([
      "Slack",
      "GitHub",
      "Notion",
      "Linear",
      "Microsoft",
    ]);
    expect(entries.slice(0, 5).every((e) => e.featured)).toBe(true);
    expect(entries.filter((e) => e.featured)).toHaveLength(5);
  });

  it("marketplace has 21, mcp has 16, skill has 5 (vercel-react-best-practices, web-design-guidelines, vercel-composition-patterns, next-best-practices, vercel-react-view-transitions), connector has 2", () => {
    expect(catalogTotals()).toEqual({
      integration: 1348,
      marketplace: 21,
      mcp: 16,
      skill: 5,
      connector: 2,
    });
    expect(all("skill").map((e) => e.name)).toEqual([
      "vercel-react-best-practices",
      "web-design-guidelines",
      "vercel-composition-patterns",
      "next-best-practices",
      "vercel-react-view-transitions",
    ]);
    for (const skill of all("skill")) {
      expect(skill.skill?.href).toMatch(
        /^https:\/\/skills\.sh\/[^/]+\/[^/]+\/[^/]+$/,
      );
      expect(skill.skill?.author).not.toBe("");
    }
    expect(all("connector").map((e) => [e.name, e.description])).toEqual([
      ["GitHub", "Link your GitHub account to HPT."],
      ["Figma", "Link your Figma account to HPT."],
    ]);
  });

  it("names and ids are unique per kind", () => {
    for (const kind of KINDS) {
      const entries = all(kind);
      expect(new Set(entries.map((e) => e.id)).size, kind).toBe(entries.length);
      expect(new Set(entries.map((e) => e.name)).size, kind).toBe(
        entries.length,
      );
    }
  });

  it("at most 1% of entries lack a logo and every referenced logo file exists", () => {
    const ALL = everyEntry();
    // Skills never carry a logo (the UI draws a book icon for kind "skill"),
    // so the 1% budget counts integration, marketplace, mcp and connector
    // only: 1 387 entries, at most 13 without a logo.
    const counted = ALL.filter((e) => e.kind !== "skill");
    expect(counted).toHaveLength(1387);
    const missing = counted.filter((e) => e.logo.light === null);
    expect(missing.length).toBeLessThanOrEqual(13);
    for (const skill of all("skill")) {
      expect(skill.logo).toEqual({ light: null, dark: null });
      expect(skill.description).toBe(`by ${skill.skill?.author}`);
    }
    for (const entry of ALL) {
      if (entry.logo.dark !== null) {
        expect(entry.logo.light, entry.id).not.toBeNull();
      }
      for (const path of [entry.logo.light, entry.logo.dark]) {
        if (path !== null) {
          expect(existsSync(logoFilePath(DATA_DIR, path)), path).toBe(true);
        }
      }
    }
  });

  it("every committed logo is already sanitized (sanitizeSvg(file) deep-equals the file content)", () => {
    let checked = 0;
    for (const entry of everyEntry()) {
      for (const path of [entry.logo.light, entry.logo.dark]) {
        if (path === null) {
          continue;
        }
        const content = readFileSync(logoFilePath(DATA_DIR, path), "utf8");
        expect(sanitizeSvg(content), path).toEqual(content);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(1300);
  });

  const LOGO_DIR = resolve(DATA_DIR, "../../../public/plugin-logos");

  /** Every committed logo file, as its public path `/plugin-logos/...`. */
  function logoFiles(): string[] {
    return readdirSync(LOGO_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) =>
        readdirSync(join(LOGO_DIR, d.name)).map(
          (file) => `/plugin-logos/${d.name}/${file}`,
        ),
      );
  }

  it("no logo file is orphaned: every file is referenced by an entry", () => {
    const referenced = new Set(
      everyEntry().flatMap((e) =>
        [e.logo.light, e.logo.dark].filter((p): p is string => p !== null),
      ),
    );
    const files = logoFiles();
    expect(files.length).toBeGreaterThan(1300);
    expect(files.filter((path) => !referenced.has(path))).toEqual([]);
  });

  it("no committed data file or logo contains the owner's account details", () => {
    const files = [
      ...readdirSync(DATA_DIR)
        .filter((f) => f.endsWith(".json") || f.endsWith(".md"))
        .map((f) => join(DATA_DIR, f)),
      ...logoFiles().map((p) =>
        join(LOGO_DIR, p.slice("/plugin-logos/".length)),
      ),
    ];
    expect(files.length).toBeGreaterThan(1300);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const needle of [
        /TungPM11/i,
        /tungp/i,
        /@gmail/i,
        /Upgrade to Connect/i,
        /is linked through your Vercel account/i,
      ]) {
        expect(needle.test(text), `${file} ${needle}`).toBe(false);
      }
    }
  });

  it("descriptions mentioning v0 are rewritten to HPT", () => {
    for (const entry of everyEntry()) {
      expect(/\bv0\b/i.test(entry.description), entry.id).toBe(false);
    }
  });
});
