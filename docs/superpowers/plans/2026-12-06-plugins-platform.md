# Plugins Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `/plugins` page of HPT (Vercel Connect, Skills, Marketplace, Connectors, MCP, Environment Variables) as an exact functional copy of v0's Plugins page, with a backend of its own: a captured catalog, per-user encrypted connections, environment variables and skills, and skills that influence generation.

**Architecture:** The catalog is a static snapshot (JSON + sanitized SVG logos) captured once from the owner's open v0 tab and served read-only and paginated. User data lives in three new Postgres tables; secrets are encrypted with AES-256-GCM using a key derived from `AUTH_SECRET`. The page is a server component shell plus client sections; enabled skills are added to the model prompt through `buildTurns` under their own character budget.

**Tech Stack:** Next.js 16, TypeScript, Drizzle + Postgres, Zod, Vitest, biome, existing `src/components/ui` (shadcn-style), `fflate` (ZIP, new, pinned).

**Spec:** `docs/superpowers/specs/2026-12-06-plugins-platform-design.md`

## Global Constraints

- Run all pnpm commands as `npx -y pnpm@10.34.9 <cmd>`; type check with `node node_modules/typescript/bin/tsc --noEmit`; `pnpm check`, `tsc` and `pnpm test` stay green at every commit. LF line endings. Commit trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Never push, never switch branches (work on `feat/plugins-platform`). Do not touch `AGENTS.md`.
- Follow the existing patterns: `handleRoute`, `assertSameOrigin`, `requireUserId`, `HttpError`, Zod, `resetDb()` + route-handler tests that mock only `requireUserId`/`assertSameOrigin` (see `src/server/chats/__tests__/chat-routes.test.ts`), Drizzle migrations additive only (`npx -y pnpm@10.34.9 db:generate`), test DB `hpt_test`.
- Catalog totals at capture (2026-12-06): Vercel Connect (kind `integration`) **1 348** unique entries incl. 5 featured (Slack, GitHub, Notion, Linear, Microsoft first); Marketplace **21**; MCP **16**; Skills **5**; Connectors 2 (GitHub, Figma); Environment Variable rows 2 (npm, Environment Variables).
- "Show more" labels and sizes (measured): Vercel Connect opens with 53 rows then `Show 24 more of <hidden>` (+24 per click; the last click reads `Show 23 more`); Marketplace 6 rows then `Show 15 more` (all remaining); MCP 6 rows then `Show 10 more of 16` (all remaining; "of" = total); **plus a "Show less"** that collapses to the initial rows. The Skills "Connect skill" menu has exactly 3 items: `Create a skill`, `Import from ZIP`, `View all on skills.sh` (external link `https://skills.sh`).
- Secrets: AES-256-GCM, random IV per record, key derived (HKDF-SHA256) from `AUTH_SECRET`, versioned ciphertext; never returned by any API after saving, never logged, never in URLs or error messages. Changing `AUTH_SECRET` must give an "unreadable, re-enter it" state, not a 500.
- Outbound server requests only: GitHub API (`https://api.github.com/user`) and Figma API (`https://api.figma.com/v1/me`) for connector validation, and the catalog skill fetch from `https://raw.githubusercontent.com/...`; timeouts (10 s) and size caps; no user-supplied URL is ever fetched.
- ZIP import: at most 1 MB compressed, 5 MB expanded, 200 entries; read `SKILL.md` only (no disk extraction); zip-slip, absolute paths and symlinks ignored; at most one skill per ZIP.
- Limits: skill content <= 100 KB, <= 50 skills per user; env value <= 8 KB, <= 100 variables per user, names `^[A-Za-z_][A-Za-z0-9_]{0,127}$`; custom MCP URL must be `https://`.
- Skills prompt budget: `SKILLS_CHARS` default **1 200** characters in total (names + descriptions first, excerpts only if room remains), configurable by env, never reducing the user's message; when skills use characters, the project-context budget shrinks by the same amount so the total stays inside the model window.
- UI copy: replace "v0" with "HPT" in any text shown to users; no text, name or logo specific to the owner's v0 account (team name, email, "TungPM11", connected state) may appear in committed data (a test greps for it). The page carries one short note: connections are stored for upcoming features and only skills affect generation today.
- The repository's `no-v0-runtime` scan test must keep passing (no forbidden strings in `src/**/*.ts(x)` outside tests).
- Logos: captured SVGs are sanitized (no script, event handlers, `foreignObject`, external references, `@import`, `javascript:`; `<style>` with media rules kept) and `/plugin-logos/*` is served with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`; an entry without a usable logo shows a letter avatar (at most 1% of entries may lack one).

## Review Focus

1. A secret (connection credential, connector token, env value) appearing in any API response, log line or error message. (Tasks 6, 7, 5)
2. User B reading or changing user A's connections, variables or skills (and user A's secret through a shared catalog id). (Tasks 6, 7, 8)
3. Malicious ZIP: zip-slip names, zip bomb (small compressed, huge expanded), 201 entries, no `SKILL.md`, nested `SKILL.md`, binary content. (Task 8)
4. `AUTH_SECRET` changed after secrets were saved: listing and managing must show "unreadable", never throw 500. (Tasks 4, 6)
5. A huge or numerous set of enabled skills evicting the user's message or project files from the model prompt. (Task 9)
6. A pasted GitHub/Figma token that the service rejects: readable error, nothing stored. (Task 6)

---

### Task 1: Catalog schema, SVG sanitizer, loader and integrity tests (fixture data)

**Files:**
- Create: `src/server/plugins/catalog.ts`, `src/server/plugins/svg.ts`, `src/data/plugins/fixtures/` (tiny fixture catalog: 3 integrations incl. 1 featured, 2 marketplace, 2 mcp, 2 skills, 2 connectors; with 2 light/dark SVGs), `src/server/plugins/__tests__/catalog.test.ts`, `src/server/plugins/__tests__/svg.test.ts`

**Interfaces:**
- Produces in `catalog.ts`:
  - `type CatalogKind = "integration" | "marketplace" | "mcp" | "skill" | "connector"`
  - `interface CatalogEntry { id: string; kind: CatalogKind; name: string; description: string; serviceKey: string; featured: boolean; logo: { light: string | null; dark: string | null }; skill?: { author: string; installs: string; href: string; source: string } }` (`logo.*` are public paths like `/plugin-logos/integration/slack.light.svg`; `skill.source` is `owner/repo/path` for the raw fetch)
  - `listCatalog(kind: CatalogKind, opts: { offset: number; limit: number }): { entries: CatalogEntry[]; total: number }` (order: featured first, then file order); `getCatalogEntry(kind: CatalogKind, id: string): CatalogEntry | null`; `catalogTotals(): Record<CatalogKind, number>`
  - `setCatalogDirForTests(dir: string | null): void` so tests can load the fixture; the default directory is `src/data/plugins/`.
  - `serviceKeyOf(name: string): string` (lowercase, remove non-alphanumerics: `"Amazon S3 - Object storage"` -> `"amazons3objectstorage"`).
- Produces in `svg.ts`: `sanitizeSvg(input: string): string | null` (null when not an SVG, malformed, or larger than 20 000 characters).

- [ ] **Step 1: Write failing tests** `svg.test.ts`: `removes script elements and event-handler attributes`; `removes foreignObject`; `removes external href and xlink:href but keeps fragment references (#id)`; `removes @import and url(http...) in style but keeps @media rules`; `rejects javascript: URLs`; `returns null for non-SVG input, unclosed tags and oversize input`; `keeps a valid logo byte-for-byte equivalent in shape` (the two real-shaped samples in the fixtures). `catalog.test.ts` (against the fixtures): `listCatalog paginates with offset/limit and reports total`; `featured entries come first`; `ids are unique per kind`; `getCatalogEntry returns null for unknown id`; `serviceKeyOf normalizes names`; `every logo path in the fixtures exists under the fixture logo dir`; `catalogTotals counts every kind`.
- [ ] **Step 2:** Run `npx -y pnpm@10.34.9 exec vitest run src/server/plugins` -> FAIL (modules missing).
- [ ] **Step 3:** Implement `svg.ts` (a small tokenizer/allowlist sanitizer; no new dependency unless justified in the report) and `catalog.ts` (reads `<dir>/<kind>.json` lazily, cached; validates each entry with Zod on load and throws a clear error naming the file and index).
- [ ] **Step 4:** Run the tests -> PASS; `pnpm check` and `tsc` clean.
- [ ] **Step 5: Commit** `feat(plugins): catalog loader and svg sanitizer`.

### Task 2: Capture the real catalog from the owner's v0 tab (gated, browser-driven)

**Files:**
- Create: `scripts/plugin-catalog/README.md` (how the capture was done and how to redo it), `scripts/plugin-catalog/normalize.mjs` (turns the raw capture into the committed data), `src/data/plugins/integration.json`, `marketplace.json`, `mcp.json`, `skill.json`, `connector.json`, `PROVENANCE.md`, `public/plugin-logos/<kind>/<id>.light.svg|.dark.svg`
- Modify: `src/server/plugins/__tests__/catalog.test.ts` (add the real-data integrity tests, which run against the default directory)

**Interfaces:**
- Consumes: Task 1 (`CatalogEntry` shape, `sanitizeSvg`, `serviceKeyOf`).
- Produces: the real catalog files with the Global Constraints totals.

- [ ] **Step 1: Write the failing real-data tests** (default directory): `integration has 1348 unique entries and the first five are Slack, GitHub, Notion, Linear, Microsoft (featured)`; `marketplace has 21, mcp has 16, skill has 5 (vercel-react-best-practices, web-design-guidelines, vercel-composition-patterns, next-best-practices, vercel-react-view-transitions), connector has 2`; `names and ids are unique per kind`; `at most 1% of entries lack a logo and every referenced logo file exists`; `every committed logo is already sanitized (sanitizeSvg(file) deep-equals the file content)`; `no committed data file contains the owner's account details` (greps `TungPM11`, `tungp`, `@gmail`, `Upgrade to Connect`, `Connected`); `descriptions mentioning v0 are rewritten to HPT`. Run -> FAIL (no data).
- [ ] **Step 2: Capture** with the Browser tools (`mcp__Claude_Browser__*`) in the owner's open tab `https://v0.app/<team>/plugins` (read-only: only click `Show N more` buttons; never click Connect, Manage, Create, Import or anything that changes state; do not sign out). Extract per row: name (`label`), description (the text node after it), logos (the row's `img` data-URI SVGs: one image = single variant; two images = light/dark pair, the one with `max-width:-1px` hack is the light one: decode with `decodeURIComponent`), featured (first 5 rows of Vercel Connect), file order; Skills: name, `by <author>`, `<n>K installs`, `href` (`https://skills.sh/<owner>/<repo>/<name>`; derive `skill.source`); Marketplace and MCP rows likewise; Connectors and the two Environment Variable rows are fixed copy you write by hand (GitHub: "Link your GitHub account to HPT." with no account name; Figma: "Paste links from Figma into HPT."; rows "npm": "Add a shared NPM_TOKEN or NPM_RC to install private packages." and "Environment Variables": "View and manage environment variables."). The raw capture is about 2.5 MB: **do not print it into the conversation**; write it to disk through a local receiver (a throwaway Node HTTP server on 127.0.0.1 that the page's JavaScript `fetch`es POSTs to, deleted afterwards; if the page's CSP blocks it, use the `window.name` hand-off to a local page, or chunked reads written to disk by script). Keep a checkpoint file per section so a failure part-way is resumable. The raw capture goes to the scratchpad/`.hpt-data/`, never committed.
- [ ] **Step 3: Normalize** with `scripts/plugin-catalog/normalize.mjs`: ids = slug of the name (collisions get `-2`), `serviceKey` via `serviceKeyOf`, sanitize every SVG, write the logo files and JSON, write `PROVENANCE.md` (source `v0.app/.../plugins`, capture date 2026-12-06, "names, descriptions and logos of third-party services, used to identify them"), rewrite descriptions that mention v0 to HPT. Fail loudly (exit code 1 with the list) when an SVG cannot be sanitized.
- [ ] **Step 4:** Run the integrity tests -> PASS. If the v0 tab is no longer available: commit the capture script and README, keep the fixture catalog as the default directory content for dev (clearly flagged in the README), record the expected totals in `catalogTotals` test constants, and report the gap instead of faking data.
- [ ] **Step 5: Commit** `feat(plugins): captured catalog snapshot` (one commit for data, one for the script).

### Task 3: Catalog API and logo headers

**Files:**
- Create: `src/app/api/plugins/catalog/route.ts`, `src/server/plugins/__tests__/catalog-route.test.ts`
- Modify: `next.config.ts` (headers for `/plugin-logos/:path*`), `src/proxy.ts` only if the matcher blocks static `/plugin-logos` (verify; keep the preview-host rules intact)

**Interfaces:**
- Consumes: `listCatalog`.
- Produces: `GET /api/plugins/catalog?kind=<CatalogKind>&offset=<int>&limit=<int>` -> `{ entries: CatalogEntry[]; total: number }` (`limit` 1..100, `offset` >= 0, authenticated users only; 400 on bad params).

- [ ] **Step 1: Failing tests:** `returns a page and the total`; `limit 101 -> 400`; `unknown kind -> 400`; `unauthenticated -> 401`; `offset beyond total returns an empty page`. A header test reads `next.config.ts` `headers()` and asserts the logo path has `X-Content-Type-Options: nosniff` and the CSP value from Global Constraints.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Implement the route and headers. **Step 4:** Run -> PASS (and fetch one logo from the dev server if it is running to see the headers). **Step 5: Commit** `feat(plugins): paginated catalog api and logo headers`.

### Task 4: Secret encryption

**Files:**
- Create: `src/server/plugins/secrets.ts`, `src/server/plugins/__tests__/secrets.test.ts`

**Interfaces:**
- Produces: `encryptSecret(plain: string): string` (format `v1.<iv>.<ciphertext>.<tag>`, base64url parts); `decryptSecret(token: string): string`; `class SecretUnreadableError extends Error`; `maskSecret(plain: string): string` (never longer than 4 visible characters).
- The key is derived with HKDF-SHA256 from the same secret the app already uses for sessions (read how `src/server/auth/auth.ts` resolves `AUTH_SECRET`, including the development default) with info `hpt-plugin-secrets-v1`.

- [ ] **Step 1: Failing tests:** `round-trips unicode and empty-ish values`; `two encryptions of the same value differ (random IV)`; `a flipped bit in any part throws SecretUnreadableError`; `a token encrypted under another AUTH_SECRET throws SecretUnreadableError` (set `process.env.AUTH_SECRET` in the test and restore it); `an unknown version prefix throws SecretUnreadableError`; `the plain value never appears in the token`; `maskSecret hides all but at most the last 4 characters`.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Implement with `node:crypto`. **Step 4:** Run -> PASS. **Step 5: Commit** `feat(plugins): AES-GCM secret encryption`.

### Task 5: Tables and stores

**Files:**
- Modify: `src/server/db/schema.ts`, `src/test/db.ts` (truncate the new tables)
- Create: migration via `db:generate`, `src/server/db/queries/plugins-store.ts`, `src/server/plugins/__tests__/plugins-store.test.ts`

**Interfaces:**
- Tables (additive): `plugin_connections(id uuid pk, user_id uuid fk users, kind varchar(16), catalog_id varchar(128), name varchar(160), config jsonb default {}, secret_encrypted text null, created_at, updated_at, unique(user_id, kind, catalog_id))`; `env_variables(id uuid pk, user_id uuid fk, name varchar(128), value_encrypted text, created_at, updated_at, unique(user_id, name))`; `skills(id uuid pk, user_id uuid fk, slug varchar(80), name varchar(160), description text, content text, source varchar(16) ('catalog'|'custom'|'zip'), catalog_id varchar(128) null, enabled boolean default true, created_at, updated_at, unique(user_id, slug))`.
- Produces in `plugins-store.ts` (all async, all scoped by `userId`): `upsertConnection(userId, input: {kind; catalogId; name; config: Record<string, string>; secretEncrypted: string | null}): Promise<ConnectionRow>`; `listConnections(userId): Promise<ConnectionRow[]>`; `getConnection(userId, kind, catalogId)`; `deleteConnection(userId, kind, catalogId): Promise<boolean>`; `listEnvVars(userId): Promise<{name; updatedAt}[]>` (no values); `getEnvVarEncrypted(userId, name)`; `upsertEnvVar(userId, name, valueEncrypted)`; `deleteEnvVar(userId, name): Promise<boolean>`; `countEnvVars(userId)`; `listSkills(userId): Promise<SkillRow[]>`; `listEnabledSkills(userId): Promise<SkillRow[]>`; `insertSkill(userId, input)`; `setSkillEnabled(userId, id, enabled): Promise<boolean>`; `deleteSkill(userId, id): Promise<boolean>`; `countSkills(userId)`.

- [ ] **Step 1: Failing tests** (real test DB, two users): `connections are unique per (user, kind, catalogId) and upsert replaces the secret`; `user B cannot see, update or delete user A's rows` (each function); `listEnvVars never returns values`; `skills slug uniqueness is per user`; `deleting a user's skill returns false for another user`; `counts are per user`.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Add tables, generate and apply the migration to the test DB (`resetDb` migrates), implement the store. **Step 4:** Run -> PASS. **Step 5: Commit** `feat(plugins): connection, env var and skill tables`.

### Task 6: Connections and connectors API

**Files:**
- Create: `src/app/api/plugins/connections/route.ts` (GET list), `src/app/api/plugins/connections/[kind]/[catalogId]/route.ts` (PUT, DELETE), `src/app/api/plugins/connections/mcp-custom/route.ts` (POST), `src/app/api/plugins/connectors/[provider]/route.ts` (PUT, DELETE), `src/server/plugins/connectors.ts`, `src/server/plugins/__tests__/connections-routes.test.ts`, `src/server/plugins/__tests__/connectors.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 4, 5.
- Produces: `type PublicConnection = { kind: CatalogKind; catalogId: string; name: string; config: Record<string, string>; status: "connected" | "unreadable"; updatedAt: string }` (NEVER a secret or a masked secret).
  - `GET /api/plugins/connections` -> `{ connections: PublicConnection[] }`.
  - `PUT /api/plugins/connections/[kind]/[catalogId]` body `{ secret: string (1..4096); config?: { baseUrl?: https URL } }` for kinds `integration|marketplace|mcp`; the entry must exist in the catalog (404 otherwise); response `{ connection: PublicConnection }`. `DELETE` -> `{ ok: true }` (idempotent).
  - `POST /api/plugins/connections/mcp-custom` body `{ name: 1..80; url: https URL; headerName?: token chars; secret?: string }` -> creates a connection with kind `mcp`, `catalogId = "custom-<uuid>"`, `config {url, headerName}`; non-https or credentials-in-URL -> 400.
  - `PUT /api/plugins/connectors/[provider]` (`provider`: `github` | `figma`) body `{ token: string }`: `validateConnectorToken(provider, token, fetchImpl?): Promise<{ login: string }>` calls only the fixed host with a 10 s timeout; success stores the encrypted token with `config { login }`; a rejected token returns 400 "GitHub rejected that token" (no token in the message) and stores nothing; `DELETE` unlinks.
- `status` is `"unreadable"` when `decryptSecret` throws; listing and managing still work, and a new PUT replaces the secret.
- Every route: `assertSameOrigin` for PUT/POST/DELETE, `requireUserId`, user-scoped store calls.

- [ ] **Step 1: Failing tests** (real DB, `fetchImpl` injected for the connector validator, handlers called directly): `list is empty at first and shows a connected entry after PUT`; `the PUT response, the list and every error body never contain the submitted secret` (assert on `JSON.stringify` of the responses) (Review Focus 1); `user B's list does not show user A's connection and B's DELETE of A's entry is a no-op` (RF 2); `unknown catalog id -> 404`; `kind connector/skill on the generic route -> 400`; `secret > 4096 chars -> 400`; `mcp-custom rejects http:// and URLs with embedded credentials`; `custom MCP appears in the list with its generated id`; `after changing AUTH_SECRET the list shows status "unreadable" and returns 200` (RF 4); `PUT after unreadable replaces the secret and the status becomes connected`; `github token rejected by the service -> 400 and nothing stored` (RF 6); `github success stores login and the token only encrypted` (read the row: `secret_encrypted` starts with `v1.` and does not contain the token); `figma uses the figma host`; `validator times out after 10 s with a readable 502`.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Implement. **Step 4:** Run -> PASS. **Step 5: Commit** `feat(plugins): connections and connectors api`.

### Task 7: Environment variables API

**Files:**
- Create: `src/app/api/plugins/env/route.ts` (GET), `src/app/api/plugins/env/[name]/route.ts` (PUT, DELETE), `src/server/plugins/env-vars.ts` (name/scope rules), `src/server/plugins/__tests__/env-routes.test.ts`

**Interfaces:**
- Produces: `RESERVED_NPM_NAMES = ["NPM_TOKEN", "NPM_RC"]`; `GET /api/plugins/env` -> `{ variables: { name: string; scope: "npm" | "general"; updatedAt: string; masked: string }[] }` (`masked` = `"********"` constant, not derived from the value); `PUT /api/plugins/env/[name]` body `{ value: string (<= 8192) }` -> `{ variable }`; `DELETE` -> `{ ok: true }`; limits 100 variables per user (409 beyond), names validated (400).

- [ ] **Step 1: Failing tests:** `list never contains values` (RF 1); `PUT stores the value encrypted (db row starts with v1.)`; `invalid names (1abc, with space, 129 chars, empty) -> 400`; `value over 8 KB -> 400`; `101st variable -> 409 and the first 100 stay`; `scope is npm for NPM_TOKEN and NPM_RC, general otherwise`; `user isolation: B cannot read, overwrite or delete A's variable` (RF 2); `upsert replaces the value and bumps updatedAt`; `DELETE is idempotent`.
- [ ] **Step 2-4:** fail, implement, pass. **Step 5: Commit** `feat(plugins): environment variables api`.

### Task 8: Skills backend (parse, ZIP import, catalog fetch, routes)

**Files:**
- Modify: `package.json` (add `fflate` pinned exactly; justify in the report)
- Create: `src/server/plugins/skills.ts`, `src/server/plugins/skill-zip.ts`, `src/server/plugins/skill-fetch.ts`, `src/app/api/plugins/skills/route.ts` (GET, POST create), `src/app/api/plugins/skills/import/route.ts` (POST multipart), `src/app/api/plugins/skills/catalog/[catalogId]/route.ts` (POST), `src/app/api/plugins/skills/[id]/route.ts` (PATCH enabled, DELETE), tests `skills.test.ts`, `skill-zip.test.ts`, `skill-routes.test.ts`

**Interfaces:**
- Produces: `parseSkillMarkdown(text: string): { name: string; description: string; body: string }` (YAML-lite front matter with `name:` and `description:`; fallbacks: first `# heading` as name, first paragraph as description; throws `SkillFormatError` when neither name nor content is usable); `slugify(name): string`.
- `extractSkillFromZip(zip: Uint8Array): { text: string }` throws `SkillZipError` with a user-readable message (limits from Global Constraints; accepts `SKILL.md` at the root or in exactly one top-level folder; ignores every other entry; never writes to disk).
- `fetchCatalogSkill(entry: CatalogEntry, fetchImpl?): Promise<string>` tries `https://raw.githubusercontent.com/<source>/SKILL.md`, then the repository's `skills/<name>/SKILL.md` convention (derive from `entry.skill.source`; the exact candidates are the builder's, all on that fixed host), 10 s timeout, 200 KB cap.
- Routes: `GET /api/plugins/skills` -> `{ skills: { id; slug; name; description; source; catalogId: string | null; enabled; contentChars; updatedAt }[] }` (no content); `POST /api/plugins/skills` body `{ name; description; content }` -> `{ skill }`; `POST /api/plugins/skills/import` (multipart field `file`) -> `{ skill }`; `POST /api/plugins/skills/catalog/[catalogId]` -> `{ skill }` (fetch + parse; 502 readable when the fetch fails, nothing stored); `PATCH /api/plugins/skills/[id]` body `{ enabled: boolean }`; `DELETE`. Limits: content <= 100 KB, <= 50 skills per user (409), slug collisions get `-2`.

- [ ] **Step 1: Failing tests:** parser: `reads front matter`, `falls back to the first heading and paragraph`, `rejects empty text`. ZIP (build zips in the test with `fflate.zipSync`): `reads SKILL.md at the root`, `reads SKILL.md inside one top-level folder`, `ignores ../evil.md, /abs/path and symlink-like entries` (RF 3), `rejects a 1 MB+ compressed file`, `rejects a zip bomb (a 10 KB zip that expands past 5 MB) before inflating` (RF 3), `rejects 201 entries`, `rejects a zip without SKILL.md`, `rejects two SKILL.md files in different folders`, `rejects binary garbage as SKILL.md`. Fetch: `uses only raw.githubusercontent.com`, `times out`, `rejects a response over 200 KB`. Routes: `create then list shows no content`; `user isolation on PATCH/DELETE/enabled` (RF 2); `catalog connect stores the fetched text and sets source "catalog"`; `fetch failure -> 502 and nothing stored`; `51st skill -> 409`; `content over 100 KB -> 400`.
- [ ] **Step 2-4:** fail, implement, pass. **Step 5: Commit** `feat(plugins): skills backend with zip import and catalog fetch`.

### Task 9: Skills in the model prompt

**Files:**
- Modify: `src/server/hpt/limits.ts` (`DEFAULT_SKILLS_CHARS = 1_200`), `src/server/hpt/model.ts` (`getSkillsChars(env?)` like `getContextChars`: trim, empty = unset, integer 0..20 000, invalid -> default with one warning; 0 disables skills), `src/server/hpt/prompt.ts`, `src/server/hpt/generate.ts` (`prepareTurns`), `.env.example`, README env table
- Test: `src/server/hpt/__tests__/prompt.test.ts`, `src/server/hpt/__tests__/generate.test.ts`, `src/server/hpt/__tests__/model.test.ts`

**Interfaces:**
- Consumes: `listEnabledSkills(userId)` (the chat owner's id comes from `getChat(chatId).user_id`).
- Produces: `buildTurns` gains optional `skills?: { name: string; description: string; content: string }[]` and `skillsBudget?: number`; `renderSkills(skills, budget): { text: string; used: number }` (header `Active skills:`, one `- name: description` line each in order, then excerpts of the content only while characters remain; never exceeds `budget`; empty text when no skills or budget 0). The skills text goes at the end of the SYSTEM turn; the project-context `budget` is reduced by `used` (never below `MIN_CONTEXT_CHARS`), and the user message is still never dropped.

- [ ] **Step 1: Failing tests:** `renderSkills respects the budget exactly and lists names first`; `with 50 skills of 100 KB each the system turn grows by at most skillsBudget characters` (RF 5); `the user message and the file path list are still present` (RF 5); `the context budget shrinks by the characters used`; `no enabled skills -> prompt identical to today's` (golden comparison with the existing output); `getSkillsChars default/override/invalid/0`; `generateReply loads the owner's enabled skills and the recorded model request contains the skill name, and a DISABLED skill is absent, and another user's skill is absent` (fake model server).
- [ ] **Step 2-4:** fail, implement, pass; run the full suite. **Step 5: Commit** `feat(plugins): enabled skills in the model prompt`.

### Task 10: Page shell, navigation, logos and "Show more/less" logic

**Files:**
- Create: `src/app/plugins/page.tsx` (server component: auth + initial data via `Suspense`), `src/features/plugins/components/plugins-page.tsx` (client: filter tabs `All | Vercel Connect | Skills | Marketplace | MCP | Environment Variables`, section order Vercel Connect, Skills, Marketplace, Connectors, MCP, Environment Variables, the note), `src/features/plugins/components/plugin-logo.tsx`, `src/features/plugins/components/catalog-section.tsx`, `src/features/plugins/lib/pagination.ts`, `src/features/plugins/lib/plugins-api.ts` (typed `requestJson` wrappers for every route above), `src/features/plugins/__tests__/pagination.test.ts`
- Modify: `src/components/layout/app-header.tsx` (`NAV_LINKS` add `{ href: "/plugins", label: "Plugins" }`)

**Interfaces:**
- Consumes: `/api/plugins/catalog`, `/api/plugins/connections`, `/api/plugins/skills`, `/api/plugins/env`.
- Produces in `pagination.ts`: `type MoreStyle = "hidden" | "total" | "plain"`; `visibleAfterMore(visible: number, total: number, step: number | "all"): number`; `moreLabel(style: MoreStyle, visible: number, total: number, step: number): string | null` (null when nothing remains); `lessVisible(initial: number): number`; `canShowLess(visible: number, initial: number): boolean`. Section configs: Vercel Connect `{ initial: 53, step: 24, style: "hidden" }`, Marketplace `{ initial: 6, step: "all", style: "plain" }`, MCP `{ initial: 6, step: "all", style: "total" }`.
- `PluginLogo({ entry }: { entry: Pick<CatalogEntry, "name" | "logo"> })`: light image `dark:hidden` and dark image `hidden dark:block` when both exist; one image when only one; letter avatar when none or on load error.

- [ ] **Step 1: Failing tests (pure logic, no component infrastructure):** `moreLabel for Vercel Connect: (53,1348) -> "Show 24 more of 1295"; (77,1348) -> "Show 24 more of 1271"; (1325,1348) -> "Show 23 more"; (1348,1348) -> null`; `Marketplace (6,21) -> "Show 15 more"`; `MCP (6,16) -> "Show 10 more of 16"`; `visibleAfterMore steps 53 -> 77 -> ... -> 1348 in 54 clicks total (53 full steps then the last)` (assert the click count: 1348 reached after exactly 54 clicks); `"all" jumps to total`; `lessVisible returns the initial count and canShowLess is false at the initial count`; a click-through simulation for each section ends with `moreLabel === null` and `visible === total`.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Implement the logic, the page, tabs, sections skeleton (Vercel Connect, Marketplace, MCP render rows with logo, name, description and a `Connect` button that does nothing yet), "Show more" (fetching the next page from the catalog API, appending without duplicates) and "Show less" (collapse without refetching), the note, loading skeletons, and the nav link. Row layout and copy match the reference (see the spec); burgundy theme and existing `Button`, `Item`, `Empty` components. **Step 4:** Run the tests -> PASS; start nothing; type check and lint clean. **Step 5: Commit** `feat(plugins): plugins page shell with catalog sections`.

### Task 11: Connect and Manage dialogs, custom MCP

**Files:**
- Create: `src/features/plugins/components/connect-dialog.tsx`, `manage-dialog.tsx`, `custom-mcp-dialog.tsx`
- Modify: `catalog-section.tsx` (row state: `Connect` -> `Connected` + `Manage`; `unreadable` shows "Re-enter credential")

**Interfaces:**
- Consumes: Task 6 routes via `plugins-api.ts`.

- [ ] **Step 1: Failing test:** `connectionState(entry, connections)` pure helper in `src/features/plugins/lib/connection-state.ts` returns `"connected" | "unreadable" | "none"` (test: matches by kind + catalogId, ignores other kinds, unreadable passes through).
- [ ] **Step 2-3:** implement the helper and the dialogs: Connect (one password-type credential field, optional base URL for integrations, Save with progress and readable errors, "Encrypted at rest, never shown again" copy), Manage (status, replace credential, Disconnect with confirm), Custom MCP (name, https URL, optional header name + secret) opened by `Connect custom`; custom MCP entries appear at the top of the MCP list with a Manage button. **Step 4:** tests, check, tsc pass; then verify in the browser against the running dev server (the in-app browser tools may be used; a throwaway local test account only): connect an entry, see `Connected`, refresh, manage, disconnect; confirm no secret in any network response (`read_network_requests`). **Step 5: Commit** `feat(plugins): connect, manage and custom MCP dialogs`.

### Task 12: Skills, Connectors and Environment Variables sections

**Files:**
- Create: `src/features/plugins/components/skills-section.tsx`, `skill-dialogs.tsx` (Create a skill, Import from ZIP, details/enable/delete), `connectors-section.tsx` (GitHub, Figma with token dialog and "Your GitHub account <login> is linked." state), `env-section.tsx`, `env-dialog.tsx` (the `npm` row manages only NPM_TOKEN/NPM_RC; the `Environment Variables` row lists and edits every other variable with masked values)

**Interfaces:**
- Consumes: Tasks 6-8 routes. The Skills section shows the five catalog skills (name, `by <author> - <installs> installs` linking to its `href`, `Connect` which calls the catalog connect route, then `Enabled` toggle + `Manage`), plus the user's own skills; the `Connect skill` dropdown has exactly `Create a skill`, `Import from ZIP`, `View all on skills.sh`.

- [ ] **Step 1: Failing test:** `skillsMenuItems` constant (exported from `skills-section.tsx` or a lib file) equals the 3 labels in order; `envScreenFor(name)` returns `"npm"` for NPM_TOKEN/NPM_RC and `"general"` otherwise; `validateEnvName` and `skillFileOk(file)` (<= 1 MB, `.zip`) pure helpers tested with edge cases.
- [ ] **Step 2-3:** implement the helpers and sections: dialogs with validation and readable errors, optimistic enable/disable with rollback on failure, file picker for ZIP, token dialog for connectors (password field, "validated with GitHub/Figma, stored encrypted"), env dialogs with add/edit/delete and masked values, the npm row note "Not applied to builds (the sandbox has no network)". **Step 4:** tests, check, tsc pass; browser verification as in Task 11 plus: create a skill and import a real small ZIP (build one with a script), enable it, then send a chat message and confirm (via the fake or real model request recorded in the dev server log or the test endpoint you add only in tests) that the skill name reaches the prompt. **Step 5: Commit** `feat(plugins): skills, connectors and environment variable sections`.

### Task 13: Side-by-side verification, docs and cleanup

**Files:**
- Modify: `README.md` (Plugins section: what works, what is stored-only, env vars `SKILLS_CHARS`), `docs/local-model-setup.md` if it mentions prompt budgets
- Create: `docs/plugins.md` (how the catalog was captured and how to refresh it, data/privacy notes, limits, the sanitized-logo policy)

- [ ] **Step 1:** Open the owner's v0 Plugins tab and HPT's `/plugins` side by side with the browser tools and compare: section order and headings, the 5 skills, the 3 menu items, initial row counts (53 / 6 / 6), the `Show more` labels through a full click-through ending at exactly 1348 / 21 / 16, `Show less` collapsing, Connectors rows, Environment Variables rows. Record every difference; fix real ones (new commits) and list the accepted ones (Figma `Connect` vs `Upgrade to Connect`, GitHub link copy, v0 -> HPT copy).
- [ ] **Step 2:** Full verification: `pnpm test`, `pnpm check`, `tsc --noEmit`, the `no-v0-runtime` scan; grep the committed data and the diff for the owner's account details; check page weight (no request for all 1 348 logos at once: logos load lazily per visible row).
- [ ] **Step 3:** Write the docs. **Step 4: Commit** `docs(plugins): plugins platform documentation`.
