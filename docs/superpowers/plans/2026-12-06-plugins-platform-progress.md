# Plugins platform: progress record

Paused on 2026-12-06 by the owner. This file records where the work stands so it can be resumed from git alone. Plan: `2026-12-06-plugins-platform.md`. Spec: `../specs/2026-12-06-plugins-platform-design.md`. Branch: `feat/plugins-platform` (built on `feat/local-model-sandbox`, whose pull request https://github.com/TungPM11/Clone/pull/1 is open and not merged).

## Roadmap agreed with the owner (three sub-projects, in this order)

1. **Plugins platform (this plan):** a `/plugins` page like v0's Plugins page, with a backend of HPT's own (catalog, connections, encrypted credentials, environment variables, skills).
2. Connected services inside generated websites, called directly from the browser (CSP allowlist per connected service, public keys as `VITE_*`, in-chat suggestions of services such as Neon or Supabase).
3. Model tool use through MCP (MCP client in the backend, tool-calling loop, behind a capability flag because the current 7B model cannot call tools reliably).

Sub-projects 2 and 3 each get their own design and plan later; do not implement them in this plan.

## Measured facts about the v0 reference page (2026-12-06)

- Vercel Connect has **1 348** unique entries (the "1295" on the page is the hidden count): 53 rows first (5 featured: Slack, GitHub, Notion, Linear, Microsoft + 48), then +24 per click, last click "Show 23 more". Marketplace 21 (6 first), MCP 16 (6 first), Skills 5, Connectors 2, Environment Variable rows 2. The page has no "Show less"; HPT adds one.

## Task status

| Task | Status | Commits |
|---|---|---|
| 1 Catalog loader + SVG sanitizer | complete (1 fix round) | 0614d06, 89b6ec7 |
| 2 Capture of the real catalog | complete | fdce082 (data), f4520c0 (script) |
| 3 Catalog API + logo headers | complete | 65334ef |
| 4 Secret encryption | complete (1 fix round) | 18fd27b, 037997d |
| 5 Tables and stores | **not started**: only a failing test file was written; it is saved in `git stash` ("WIP Task 5: plugins-store.test.ts") on the owner's machine, not in any commit | none |
| 6 Connections + connectors API | pending | |
| 7 Environment variables API | pending | |
| 8 Skills backend | pending | |
| 9 Skills in the model prompt | pending | |
| 10-12 Plugins page UI | pending | |
| 13 Side-by-side verification + docs | pending | |
| Final whole-branch review | pending | |

Every completed task went through an independent review (spec + quality), and every Important finding was fixed and re-reviewed. Baseline at the pause: `pnpm test` 441 passed / 9 skipped, `tsc` clean, `pnpm check` no errors (8 pre-existing warnings).

## Rulings taken during execution

1. Tests for later tasks use the fixture catalog (`setCatalogDirForTests(FIXTURE_DIR)`), never the real data; the default catalog dir throws a clear error if a JSON file is missing.
2. The "owner account details" grep in the data tests uses `TungPM11`, `tungp`, `@gmail`, `Upgrade to Connect`, `is linked through your Vercel account` (not the bare word "Connected").
3. `sanitizeSvg` is idempotent; it accepts and drops an `<?xml?>` prolog and a simple DOCTYPE, rejects DOCTYPE with an internal subset, ENTITY and other processing instructions; CSS inside CDATA in `<style>` is unwrapped and rebuilt. Its size cap is `MAX_SVG_CHARS = 128 000` (was 20 000) so large real logos are kept; cost: about 5.3 MB of committed logos.
4. A PUT on a custom MCP connection (`catalogId` starting with `custom-`) is accepted only if that user already has the connection row.
5. Skills have `logo` null (the UI draws a book icon) and description `by <author>`; the "at most 1% without logo" test counts only integration, marketplace, mcp and connector (1 387 entries; 11 lack a logo = 0.79%); the catalog entry named "v0" is kept; PNG-only rows get letter avatars.
6. The secrets module uses the published default secret only when `NODE_ENV` is `development` or `test`; any other environment without `AUTH_SECRET` throws "AUTH_SECRET is not set".

## Deferred minor findings (triage at the final review)

- Sanitizer output can be malformed XML for control characters; some filter primitives are not allowlisted; ids containing `data:` are dropped; `serviceKeyOf` degrades for non-Latin names; loader does not check duplicate ids at load time; stray `]]>` can survive CDATA unwrapping.
- Catalog: 92 of 186 light/dark pairs are byte-identical (about 313 KB of duplicates; the normalizer could write `dark: null`); `normalize.mjs` prints a Node warning on every run; the owner-detail test misses SVGs and orphan logos.
- Catalog API: logo `Cache-Control: immutable` for one year on unhashed names (consider a day-scale max-age); no `Cache-Control` on the authenticated API response; the `/plugins` tracing key in `next.config.ts` needs the Task 10 page to exist at exactly `/plugins`; tracing never verified in a production build.
- Secrets: no length cap on the token before `split` in `decryptSecret`; whitespace-only `AUTH_SECRET` accepted; `maskSecret` reveals 4 of 12 characters and slices UTF-16 units; tests do not pin the truncated-canonical-tag check or `authTagLength`.

## Environment state

- The dev database `hpt` has **not** received the plugin tables yet: run `npx -y pnpm@10.34.9 db:migrate` after Task 5 lands. The test database `hpt_test` migrates itself through `resetDb()`.
- The owner's `next dev` on port 3001 predates several changes (config headers, new routes): restart it to see them.
- Ollama (qwen2.5-coder:7b), Docker, Postgres (`hpt-postgres`, port 5433) and the GitHub CLI are installed; the in-app browser still has the owner's v0 Plugins tab open (needed only for re-capturing the catalog; see `scripts/plugin-catalog/README.md`).

## How to resume

1. Check out `feat/plugins-platform`; run `npx -y pnpm@10.34.9 install`, then `npx -y pnpm@10.34.9 test` (expect 441 passed).
2. Read the plan, start at Task 5 (restore the stashed test with `git stash pop` if it is still available, or rewrite it from the Task 5 brief in the plan), and continue task by task with a review after each, as before.
