import { existsSync, readFileSync } from "node:fs";
import {
  dirname,
  isAbsolute,
  join,
  relative as relativePath,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export type CatalogKind =
  | "integration"
  | "marketplace"
  | "mcp"
  | "skill"
  | "connector";

export const CATALOG_KINDS: readonly CatalogKind[] = [
  "integration",
  "marketplace",
  "mcp",
  "skill",
  "connector",
];

const LOGO_PATH =
  /^\/plugin-logos\/(?:integration|marketplace|mcp|skill|connector)\/[a-z0-9][a-z0-9._-]*\.(?:light|dark)\.svg$/;

export function isCatalogKind(value: unknown): value is CatalogKind {
  return (
    typeof value === "string" &&
    (CATALOG_KINDS as readonly string[]).includes(value)
  );
}

function assertKind(kind: unknown): asserts kind is CatalogKind {
  if (!isCatalogKind(kind)) {
    throw new Error("Unknown catalog kind");
  }
}

const logoPathSchema = z
  .string()
  .refine((v) => LOGO_PATH.test(v) && !v.includes(".."), {
    message: "must be /plugin-logos/<kind>/<name>.(light|dark).svg",
  })
  .nullable();

const entrySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["integration", "marketplace", "mcp", "skill", "connector"]),
  name: z.string().min(1),
  description: z.string(),
  serviceKey: z.string().min(1),
  featured: z.boolean(),
  logo: z.object({
    light: logoPathSchema,
    dark: logoPathSchema,
  }),
  skill: z
    .object({
      author: z.string(),
      installs: z.string(),
      // Rendered as a link: https only.
      href: z.string().refine((v) => URL.parse(v)?.protocol === "https:", {
        message: "must be an https URL",
      }),
      source: z.string(),
    })
    .optional(),
});

export interface CatalogEntry {
  id: string;
  kind: CatalogKind;
  name: string;
  description: string;
  serviceKey: string;
  featured: boolean;
  logo: { light: string | null; dark: string | null };
  skill?: { author: string; installs: string; href: string; source: string };
}

const LOGO_PREFIX = "/plugin-logos/";

function findDefaultDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const fromModule = resolve(here, "../../data/plugins");
  if (existsSync(fromModule)) {
    return fromModule;
  }
  return resolve(process.cwd(), "src/data/plugins");
}

const DEFAULT_DIR = findDefaultDir();
const PUBLIC_LOGO_DIR = resolve(DEFAULT_DIR, "../../../public/plugin-logos");

/** Absolute path of the tiny fixture catalog used by tests. */
export const FIXTURE_DIR: string = join(DEFAULT_DIR, "fixtures");

let currentDir = DEFAULT_DIR;
const cache = new Map<string, Map<CatalogKind, CatalogEntry[]>>();

export function setCatalogDirForTests(dir: string | null): void {
  currentDir = dir === null ? DEFAULT_DIR : resolve(dir);
  cache.clear();
}

export function serviceKeyOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Maps a public logo path (`/plugin-logos/<kind>/<file>`) to its file on disk:
 * `public/plugin-logos/` for the default catalog, `<dir>/logos/` otherwise.
 */
export function logoFilePath(dir: string, publicPath: string): string {
  if (!LOGO_PATH.test(publicPath) || publicPath.includes("..")) {
    throw new Error(`Invalid plugin logo path: ${publicPath}`);
  }
  const rest = publicPath.slice(LOGO_PREFIX.length);
  const base =
    resolve(dir) === DEFAULT_DIR
      ? PUBLIC_LOGO_DIR
      : join(resolve(dir), "logos");
  const target = resolve(base, rest);
  const relative = relativePath(base, target);
  if (relative.startsWith("..") || isAbsolute(relative)) {
    throw new Error(`Invalid plugin logo path: ${publicPath}`);
  }
  return target;
}

function freezeEntry(entry: CatalogEntry): CatalogEntry {
  Object.freeze(entry.logo);
  if (entry.skill) {
    Object.freeze(entry.skill);
  }
  return Object.freeze(entry);
}

function loadKind(kind: CatalogKind): CatalogEntry[] {
  assertKind(kind);
  let perDir = cache.get(currentDir);
  if (!perDir) {
    perDir = new Map();
    cache.set(currentDir, perDir);
  }
  const cached = perDir.get(kind);
  if (cached) {
    return cached;
  }

  const file = join(currentDir, `${kind}.json`);
  if (!existsSync(file)) {
    throw new Error(
      `Catalog file not found: ${file}. Run the catalog capture (scripts/plugin-catalog) or use the fixtures.`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(
      `Catalog file ${file} is not valid JSON: ${(error as Error).message}`,
    );
  }
  if (!Array.isArray(raw)) {
    throw new Error(`Catalog file ${file} must contain a JSON array`);
  }
  const seen = new Set<string>();
  const entries: CatalogEntry[] = raw.map((item, index) => {
    const parsed = entrySchema.safeParse(item);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.join(".") || "(root)";
      throw new Error(
        `Catalog file ${file} entry ${index}: ${where} ${issue?.message ?? "invalid"}`,
      );
    }
    if (parsed.data.kind !== kind) {
      throw new Error(
        `Catalog file ${file} entry ${index}: kind "${parsed.data.kind}" does not match "${kind}"`,
      );
    }
    if (seen.has(parsed.data.id)) {
      throw new Error(
        `Catalog file ${file} entry ${index}: duplicate id "${parsed.data.id}"`,
      );
    }
    seen.add(parsed.data.id);
    return freezeEntry(parsed.data);
  });
  // Entries are shared by every caller through the cache: frozen, so a
  // caller cannot change what the next request sees.
  const ordered = Object.freeze([
    ...entries.filter((e) => e.featured),
    ...entries.filter((e) => !e.featured),
  ]) as CatalogEntry[];
  perDir.set(kind, ordered);
  return ordered;
}

export function listCatalog(
  kind: CatalogKind,
  opts: { offset: number; limit: number },
): { entries: CatalogEntry[]; total: number } {
  assertKind(kind);
  const all = loadKind(kind);
  const offset = Math.max(0, opts.offset);
  return {
    entries: all.slice(offset, offset + Math.max(0, opts.limit)),
    total: all.length,
  };
}

export function getCatalogEntry(
  kind: CatalogKind,
  id: string,
): CatalogEntry | null {
  assertKind(kind);
  if (typeof id !== "string") {
    throw new Error("Catalog entry id must be a string");
  }
  return loadKind(kind).find((e) => e.id === id) ?? null;
}

export function catalogTotals(): Record<CatalogKind, number> {
  return {
    integration: loadKind("integration").length,
    marketplace: loadKind("marketplace").length,
    mcp: loadKind("mcp").length,
    skill: loadKind("skill").length,
    connector: loadKind("connector").length,
  };
}
