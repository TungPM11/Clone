#!/usr/bin/env node
/**
 * Turns the raw capture of the v0 Plugins page (see README.md) into the
 * committed catalog: src/data/plugins/<kind>.json, PROVENANCE.md and
 * public/plugin-logos/<kind>/<id>.<light|dark>.svg.
 *
 * Deterministic and idempotent: same capture in, same bytes out. Exits 1 with
 * the list of problems when the capture is incomplete or when more than 1% of
 * the entries would end up without a logo.
 *
 * Usage: node scripts/plugin-catalog/normalize.mjs [captureDir]
 *   captureDir defaults to .hpt-data/plugin-capture
 * Needs a Node.js that strips TypeScript types (>= 22.18), or run it with
 * `npx tsx scripts/plugin-catalog/normalize.mjs`.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { sanitizeSvg, MAX_SVG_CHARS } = await import(
  pathToFileURL(join(ROOT, "src/server/plugins/svg.ts")).href
);
const { serviceKeyOf } = await import(
  pathToFileURL(join(ROOT, "src/server/plugins/catalog.ts")).href
);

const CAPTURE_DIR = resolve(
  process.argv[2] ?? join(ROOT, ".hpt-data/plugin-capture"),
);
const DATA_DIR = join(ROOT, "src/data/plugins");
const LOGO_DIR = join(ROOT, "public/plugin-logos");
const CAPTURE_DATE = "2026-12-06";
const FEATURED_COUNT = 5;

/** Theme colors v0 uses for its monochrome logos (light / dark theme). */
const INK = { light: "#171717", dark: "#ededed" };

/**
 * Marketplace / MCP rows whose logo on the page is a raster image (PNG): the
 * same service's SVG logo from the Vercel Connect list is reused. Exact
 * serviceKey matches are automatic; these are the explicit name aliases.
 */
const LOGO_ALIASES = {
  "Resend email": "Resend",
  fal: "Fal.ai",
  "Upstash for Redis": "Upstash Redis",
  Context7: "Context7 MCP",
};

/** Hand-written rows (account-specific on the page, so never captured). */
const CONNECTORS = [
  { name: "GitHub", description: "Link your GitHub account to HPT." },
  { name: "Figma", description: "Paste links from Figma into HPT." },
];

const failures = [];
const report = [];
const rewrites = [];

function fail(message) {
  failures.push(message);
}

function readJson(file) {
  const path = join(CAPTURE_DIR, file);
  if (!existsSync(path)) {
    fail(`missing capture file ${file}`);
    return null;
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

// ------------------------------------------------------------------ capture

function readCapture() {
  const manifest = readJson("manifest.json");
  if (!manifest) {
    return null;
  }
  const integration = [];
  for (let page = 0; page < manifest.integrationPages; page += 1) {
    const chunk = readJson(`integration-${String(page).padStart(2, "0")}.json`);
    if (chunk && chunk.offset !== integration.length) {
      fail(
        `integration page ${page} starts at ${chunk.offset}, expected ${integration.length}`,
      );
    }
    integration.push(...(chunk?.rows ?? []));
  }
  const capture = {
    integration,
    marketplace: readJson("marketplace.json") ?? [],
    mcp: readJson("mcp.json") ?? [],
    skill: readJson("skill.json") ?? [],
    connectorLogos: readJson("connector-logos.json") ?? [],
  };
  for (const [kind, count] of Object.entries(manifest.counts)) {
    if (capture[kind]?.length !== count) {
      fail(
        `${kind}: manifest says ${count} rows, capture has ${capture[kind]?.length}`,
      );
    }
  }
  return capture;
}

// ---------------------------------------------------------------------- ids

function slugify(name) {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function makeIds(names) {
  const used = new Set();
  return names.map((name, index) => {
    const base = slugify(name) || `entry-${index + 1}`;
    let id = base;
    for (let n = 2; used.has(id); n += 1) {
      id = `${base}-${n}`;
    }
    used.add(id);
    return id;
  });
}

// --------------------------------------------------------------- SVG prep

function attrsOf(tag) {
  const attrs = {};
  for (const m of tag.matchAll(
    /([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    attrs[m[1]] = m[2] ?? m[3];
  }
  return attrs;
}

function num(value, fallback) {
  const n = Number.parseFloat(value ?? "");
  return Number.isFinite(n) ? n : fallback;
}

function round(n) {
  return Number(n.toFixed(4)).toString();
}

const VIEWPORT_ATTRS = new Set([
  "x",
  "y",
  "width",
  "height",
  "viewBox",
  "preserveAspectRatio",
  "xmlns",
  "xmlns:xlink",
  "version",
]);

/** `<svg>` nested in the root → `<g transform>` (the sanitizer drops nested svg). */
function nestedSvgToGroup(tag, rootBox) {
  const a = attrsOf(tag);
  const x = num(a.x, 0);
  const y = num(a.y, 0);
  const vb = (a.viewBox ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const hasBox =
    vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0;
  const w = num(a.width, rootBox ? rootBox[2] : Number.NaN);
  const h = num(a.height, rootBox ? rootBox[3] : Number.NaN);
  let transform = `translate(${round(x)} ${round(y)})`;
  if (hasBox && Number.isFinite(w) && Number.isFinite(h)) {
    const [vx, vy, vw, vh] = vb;
    const par = (a.preserveAspectRatio ?? "xMidYMid meet").trim();
    let sx = w / vw;
    let sy = h / vh;
    let tx = x;
    let ty = y;
    if (par !== "none") {
      const s = par.endsWith("slice") ? Math.max(sx, sy) : Math.min(sx, sy);
      sx = s;
      sy = s;
      const align = par.split(/\s+/)[0];
      const fx = align.startsWith("xMin")
        ? 0
        : align.startsWith("xMax")
          ? 1
          : 0.5;
      const fy = align.includes("YMin") ? 0 : align.includes("YMax") ? 1 : 0.5;
      tx += (w - vw * s) * fx;
      ty += (h - vh * s) * fy;
    }
    transform = `matrix(${[sx, 0, 0, sy, tx - vx * sx, ty - vy * sy].map(round).join(" ")})`;
  }
  const kept = Object.entries(a)
    .filter(([k]) => !VIEWPORT_ATTRS.has(k))
    .map(([k, v]) => ` ${k}="${v}"`)
    .join("");
  return `<g transform="${transform}"${kept}${tag.endsWith("/>") ? "/>" : ">"}`;
}

function flattenNestedSvg(svg) {
  let depth = 0;
  let rootBox = null;
  let flattened = 0;
  const out = svg.replace(/<\/?svg\b[^>]*>/gi, (tag) => {
    if (tag.startsWith("</")) {
      depth -= 1;
      return depth >= 1 ? "</g>" : tag;
    }
    const selfClosing = tag.endsWith("/>");
    if (depth === 0) {
      const vb = (attrsOf(tag).viewBox ?? "")
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      rootBox = vb.length === 4 && vb.every(Number.isFinite) ? vb : null;
      depth += selfClosing ? 0 : 1;
      return tag;
    }
    flattened += 1;
    depth += selfClosing ? 0 : 1;
    return nestedSvgToGroup(tag, rootBox);
  });
  return { svg: out, flattened };
}

/** Inline DOM icons lack xmlns and draw with currentColor: make a themed file. */
function themeInlineIcon(svg, theme) {
  let out = svg;
  if (!/^<svg\b[^>]*\sxmlns=/.test(out)) {
    out = out.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return out
    .replace(/^(<svg\b[^>]*?)\sstyle="[^"]*"/, "$1")
    .replace(/^<svg\b/, `<svg style="color:${INK[theme]}"`);
}

/** Lossy but visually neutral at icon size: collapses whitespace and rounds numbers. */
function compact(svg) {
  const vb = (/viewBox="([^"]*)"/.exec(svg)?.[1] ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const size = Math.max(vb[2] || 0, vb[3] || 0);
  const decimals = size >= 100 ? 1 : size >= 10 ? 2 : 3;
  const roundAll = (value) =>
    value
      .replace(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi, (m) => {
        const n = Number(m);
        return Number.isFinite(n)
          ? Number(n.toFixed(decimals))
              .toString()
              .replace(/^(-?)0\./, "$1.")
          : m;
      })
      .replace(/\s*,\s*/g, ",")
      .replace(/ (?=-)/g, "");
  return svg
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/>\s+</g, "><")
    .replace(/\s+/g, " ")
    .replace(
      /\s(d|points|transform)="([^"]*)"/g,
      (_m, attr, value) => ` ${attr}="${roundAll(value)}"`,
    );
}

function elementNames(svg) {
  const names = {};
  for (const m of svg.matchAll(/<([A-Za-z][\w:.-]*)/g)) {
    names[m[1]] = (names[m[1]] ?? 0) + 1;
  }
  return names;
}

/** Sanitizes one captured logo; records anything rejected or materially changed. */
function cleanLogo(raw, ctx) {
  const steps = [];
  let svg = raw;
  const flat = flattenNestedSvg(svg);
  if (flat.flattened > 0) {
    svg = flat.svg;
    steps.push(`nested <svg> x${flat.flattened} flattened to <g transform>`);
  }
  let clean = sanitizeSvg(svg);
  if (clean === null && svg.length > MAX_SVG_CHARS) {
    const small = compact(svg);
    if (small.length <= MAX_SVG_CHARS) {
      svg = small;
      clean = sanitizeSvg(svg);
      steps.push(`compacted ${raw.length} -> ${small.length} chars`);
    }
  }
  if (clean === null) {
    report.push({
      ...ctx,
      reason: "rejected",
      detail:
        svg.length > MAX_SVG_CHARS
          ? `oversized: ${svg.length} chars > ${MAX_SVG_CHARS} even after compaction`
          : "sanitizer returned null",
    });
    return null;
  }
  const before = elementNames(svg);
  const after = elementNames(clean);
  const dropped = Object.keys(before)
    .filter((n) => (after[n] ?? 0) < before[n])
    .sort();
  if (dropped.length > 0) {
    steps.push(`dropped elements: ${dropped.join(", ")}`);
  }
  if (steps.length > 0) {
    report.push({ ...ctx, reason: "changed", detail: steps.join("; ") });
  }
  return clean;
}

// ------------------------------------------------------------------ logos

function themeOf(logo, count) {
  const cls = ` ${logo.cls ?? ""} `;
  if (/ (dark:hidden|geist-hide-on-dark) /.test(cls)) {
    return "light";
  }
  if (/ (dark:block|geist-hide-on-light) /.test(cls)) {
    return "dark";
  }
  return count === 1 ? "single" : null;
}

/** Returns { light, dark } sanitized SVG strings (or null) for a captured row. */
function rowLogos(row, kind, id) {
  const out = { light: null, dark: null };
  const logos = row.logos ?? [];
  for (const logo of logos) {
    const theme = themeOf(logo, logos.length);
    if (theme === null) {
      fail(`${kind}/${id}: cannot tell light from dark logo`);
      continue;
    }
    if (logo.type === "raster") {
      out.raster = true;
      continue;
    }
    if (logo.type === "error" || typeof logo.svg !== "string") {
      report.push({
        kind,
        id,
        variant: theme,
        reason: "rejected",
        detail: `capture error: ${logo.error ?? "no svg"}`,
      });
      continue;
    }
    if (
      logo.type === "inline-svg" &&
      theme === "single" &&
      /currentColor/i.test(logo.svg)
    ) {
      out.light = cleanLogo(themeInlineIcon(logo.svg, "light"), {
        kind,
        id,
        variant: "light",
      });
      out.dark = cleanLogo(themeInlineIcon(logo.svg, "dark"), {
        kind,
        id,
        variant: "dark",
      });
      continue;
    }
    const raw =
      logo.type === "inline-svg"
        ? themeInlineIcon(logo.svg, theme === "dark" ? "dark" : "light")
        : logo.svg;
    const variant = theme === "dark" ? "dark" : "light";
    out[variant] = cleanLogo(raw, { kind, id, variant });
  }
  if (out.light === null && out.dark !== null) {
    out.light = out.dark;
    out.dark = null;
  }
  return out;
}

// ------------------------------------------------------------- normalize

function describe(kind, id, text) {
  const value = (text ?? "").trim();
  if (!/\bv0\b/i.test(value)) {
    return value;
  }
  const rewritten = value.replace(/\bv0\b/gi, "HPT");
  rewrites.push({ kind, id, from: value, to: rewritten });
  return rewritten;
}

function buildRows(kind, rows) {
  const ids = makeIds(rows.map((r) => r.name));
  return rows.map((row, index) => {
    const id = ids[index];
    const name = row.name.trim();
    if (!name) {
      fail(`${kind} row ${index}: empty name`);
    }
    if (/\bv0\b/i.test(name)) {
      // A third-party service really called "v0" (Vercel Connect lists it):
      // its name identifies it and is kept; only descriptions are rewritten.
      rewrites.push({ kind, id, name, note: "name kept (service name)" });
    }
    return {
      id,
      kind,
      name,
      description: describe(kind, id, row.description),
      serviceKey: serviceKeyOf(name) || id,
      featured: kind === "integration" && index < FEATURED_COUNT,
      // Skills: the page shows a generic book icon, which the UI draws itself.
      svg:
        kind === "skill"
          ? { light: null, dark: null }
          : rowLogos(row, kind, id),
    };
  });
}

function substituteRasterLogos(entries, integration) {
  const byKey = new Map(integration.map((e) => [e.serviceKey, e]));
  const byName = new Map(integration.map((e) => [e.name, e]));
  for (const entry of entries) {
    if (!entry.svg.raster || entry.svg.light !== null) {
      continue;
    }
    const alias = LOGO_ALIASES[entry.name];
    const source = alias ? byName.get(alias) : byKey.get(entry.serviceKey);
    if (source?.svg.light) {
      entry.svg = { light: source.svg.light, dark: source.svg.dark };
      report.push({
        kind: entry.kind,
        id: entry.id,
        reason: "substituted",
        detail: `raster logo on the page; reused the SVG logo of integration "${source.name}"`,
      });
    } else {
      report.push({
        kind: entry.kind,
        id: entry.id,
        reason: "rejected",
        detail:
          "raster (PNG) logo on the page and no same-service SVG logo in the capture",
      });
    }
  }
}

function parseSkill(row, entry) {
  const by = /^by\s+(.+?)\s+[—–-]\s+(\S+)\s+installs?$/i.exec(row.byline ?? "");
  const href = /^https:\/\/skills\.sh\/([\w.-]+)\/([\w.-]+)\/([\w.-]+)$/.exec(
    row.href ?? "",
  );
  if (!(by && href)) {
    fail(`skill/${entry.id}: cannot parse byline or href`);
    return undefined;
  }
  return {
    author: by[1],
    installs: by[2],
    href: row.href,
    source: `${href[1]}/${href[2]}/skills/${href[3]}`,
  };
}

function finalize(entry) {
  const { svg, ...rest } = entry;
  const logo = {
    light:
      svg.light === null
        ? null
        : `/plugin-logos/${entry.kind}/${entry.id}.light.svg`,
    dark:
      svg.dark === null
        ? null
        : `/plugin-logos/${entry.kind}/${entry.id}.dark.svg`,
  };
  const out = { ...rest, logo };
  if (entry.skill) {
    out.skill = entry.skill;
  }
  return out;
}

function writeOutputs(byKind) {
  for (const [kind, entries] of Object.entries(byKind)) {
    const dir = join(LOGO_DIR, kind);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const entry of entries) {
      for (const variant of ["light", "dark"]) {
        if (entry.svg[variant] !== null) {
          writeFileSync(
            join(dir, `${entry.id}.${variant}.svg`),
            entry.svg[variant],
          );
        }
      }
    }
    const json = entries.map(finalize);
    writeFileSync(
      join(DATA_DIR, `${kind}.json`),
      `${JSON.stringify(json, null, 2)}\n`,
    );
  }
}

function provenance(byKind, missing) {
  const count = (k) => byKind[k].length;
  return `# Plugin catalog provenance

- **Source:** the Plugins page of v0 (\`https://v0.app/<team>/plugins\`), read in a signed-in browser tab, every "Show N more" list expanded.
- **Capture date:** ${CAPTURE_DATE}.
- **How:** read-only DOM extraction, then \`scripts/plugin-catalog/normalize.mjs\` (see \`scripts/plugin-catalog/README.md\`).

## Captured

| Kind (file) | Section on the page | Entries |
| --- | --- | --- |
| \`integration.json\` | Vercel Connect (first ${FEATURED_COUNT} are the featured rows) | ${count("integration")} |
| \`marketplace.json\` | Marketplace | ${count("marketplace")} |
| \`mcp.json\` | MCP | ${count("mcp")} |
| \`skill.json\` | Skills | ${count("skill")} |

Per entry only: name, description, logo (light/dark SVG, sanitized), featured flag, order, and for skills the author, install count (as shown on the page), skills.sh link and source path. Descriptions that mentioned "v0" say "HPT" instead.

Logos are served from \`public/plugin-logos/<kind>/<id>.<light|dark>.svg\`. Every SVG went through \`sanitizeSvg\`; ${missing} entries have no usable logo and show a letter avatar. Marketplace and MCP rows whose logo on the page is a PNG reuse the same service's SVG logo from the Vercel Connect list. Other PNG-only rows show a letter avatar. Skills have no logo (the page shows a generic book icon, which the UI draws itself); their description is the page's "by <author>" line.

## Written by hand (not captured)

- \`connector.json\`: GitHub ("Link your GitHub account to HPT.") and Figma ("Paste links from Figma into HPT."); only their logos come from the page. The page's connector text is specific to the signed-in account and is not stored.
- The two Environment Variables rows (npm, Environment Variables) are UI copy, not catalog data.

No account-specific data (team name, user name, e-mail, connection state, plan prompts) is stored.

## Ownership

Names, descriptions and logos belong to their respective owners. They are shown only to identify the third-party services.
`;
}

function main() {
  const capture = readCapture();
  if (!capture) {
    return finish(null);
  }
  const integration = buildRows("integration", capture.integration);
  const marketplace = buildRows("marketplace", capture.marketplace);
  const mcp = buildRows("mcp", capture.mcp);
  const skill = buildRows("skill", capture.skill).map((entry, i) => {
    const meta = parseSkill(capture.skill[i], entry);
    // The page shows no description for skills, only "by <author>".
    return { ...entry, description: `by ${meta?.author ?? ""}`, skill: meta };
  });
  substituteRasterLogos([...marketplace, ...mcp], integration);

  const connectorIds = makeIds(CONNECTORS.map((c) => c.name));
  const connector = CONNECTORS.map((c, i) => {
    const id = connectorIds[i];
    const row = capture.connectorLogos.find((r) => r.name === c.name);
    if (!row) {
      fail(`connector/${id}: logo not captured`);
    }
    return {
      id,
      kind: "connector",
      name: c.name,
      description: c.description,
      serviceKey: serviceKeyOf(c.name),
      featured: false,
      svg: row ? rowLogos(row, "connector", id) : { light: null, dark: null },
    };
  });

  const byKind = { integration, marketplace, mcp, skill, connector };
  return finish(byKind);
}

function finish(byKind) {
  if (!byKind) {
    return report1(failures);
  }
  const all = Object.values(byKind).flat();
  // Skills never carry a logo (the UI draws a book icon): not in the budget.
  const withLogos = all.filter((e) => e.kind !== "skill");
  const missing = withLogos.filter((e) => e.svg.light === null);
  const budget = Math.floor(withLogos.length / 100);
  if (missing.length > budget) {
    fail(
      `${missing.length} entries without a logo (budget ${budget} = 1% of ${withLogos.length}): ${missing.map((e) => `${e.kind}/${e.id}`).join(", ")}`,
    );
  }
  const summary = {
    entries: Object.fromEntries(
      Object.entries(byKind).map(([k, v]) => [k, v.length]),
    ),
    logoFiles: all.reduce(
      (n, e) => n + (e.svg.light ? 1 : 0) + (e.svg.dark ? 1 : 0),
      0,
    ),
    missingLogos: missing.map((e) => `${e.kind}/${e.id}`),
    counts: report.reduce((acc, r) => {
      acc[r.reason] = (acc[r.reason] ?? 0) + 1;
      return acc;
    }, {}),
    rewrites,
  };
  mkdirSync(CAPTURE_DIR, { recursive: true });
  writeFileSync(
    join(CAPTURE_DIR, "logo-report.json"),
    `${JSON.stringify({ summary, items: report }, null, 2)}\n`,
  );
  if (failures.length > 0) {
    return report1(failures);
  }
  writeOutputs(byKind);
  writeFileSync(
    join(DATA_DIR, "PROVENANCE.md"),
    provenance(byKind, missing.length),
  );
  console.log(JSON.stringify(summary, null, 2));
  return 0;
}

function report1(list) {
  console.error(`normalize failed (${list.length}):`);
  for (const item of list) {
    console.error(`  - ${item}`);
  }
  return 1;
}

process.exitCode = main();
