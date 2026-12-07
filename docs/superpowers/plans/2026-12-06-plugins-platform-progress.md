# Plugins platform: progress record

Updated 2026-12-07 after the final review and its fix wave. Project 1 is complete (Tasks 1 to 13, final review, one fix wave); what remains is pushing and merging, then projects 2 and 3. This file is the durable record (the controller's scratch ledger is git-ignored), so a new session or a new machine can resume from git alone. Plan: `2026-12-06-plugins-platform.md`. Spec: `../specs/2026-12-06-plugins-platform-design.md`. Branch: `feat/plugins-platform` (built on `feat/local-model-sandbox`, whose pull request https://github.com/TungPM11/Clone/pull/1 is open and not merged).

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
| 5 Tables and stores | complete | 9b5d45a (migration 0007) |
| 6 Connections + connectors API | complete | 8db5780 |
| 7 Environment variables API | complete | e55d909 |
| 8 Skills backend | complete (1 fix round: ReDoS) | ee19c5c, d0f0ed8, ea1d3c7 |
| 9 Skills in the model prompt | complete | 05318e6 |
| 10 Plugins page shell, catalog sections | complete | 5c9ae9b |
| 11 Connect, manage and custom MCP dialogs | complete | 288115c |
| 12 Skills, connectors, env var sections | complete (1 fix round: dialog races) | 2434b41, 932c437, 6a4ae8d, 706cab9 |
| 13 Side-by-side verification, docs, setup guide | complete | 2c6438c (docs), e382bdb (Vietnamese guide), plus this record |
| Final whole-branch review | complete: ready to merge with fixes, all fixed in one wave | 7766169, e37b79b, 639cc8e, fddf23d, 1b32a7a, plus the docs commit |

Documents commits: 73de0d2 plan, d82f20b design, 5d9446d roadmap, c744185 earlier version of this record. Every completed task went through an independent review (spec + quality) and every Important finding was fixed and re-reviewed. State at Task 13: `pnpm test` 747 passed / 9 skipped, `tsc` clean, `pnpm check` no errors (8 pre-existing warnings, 1 info). The side-by-side check found no behavior or structure difference to fix (the v0 tab was gone, so it was done against the measured facts above): section order and headings, the 6 filter tabs, the 5 skills, the 3 `Connect skill` menu items, 53/6/6 initial rows, `Show 24 more of 1295` through the last `Show 23 more` (54 clicks, exactly 1 348 / 21 / 16 unique rows), `Show less` back to 53/6/6. First load requested 17 logo images (lazy).

## Rulings taken during execution

1. Tests for later tasks use the fixture catalog (`setCatalogDirForTests(FIXTURE_DIR)`), never the real data; the default catalog dir throws a clear error if a JSON file is missing.
2. The "owner account details" grep in the data tests uses `TungPM11`, `tungp`, `@gmail`, `Upgrade to Connect`, `is linked through your Vercel account` (not the bare word "Connected"). `TungPM11` stays in README and `src/lib/links.ts` as the repository owner.
3. `sanitizeSvg` is idempotent; it accepts and drops an `<?xml?>` prolog and a simple DOCTYPE, rejects DOCTYPE with an internal subset, ENTITY and other processing instructions; CSS inside CDATA in `<style>` is unwrapped and rebuilt. Size cap `MAX_SVG_CHARS = 128 000` (was 20 000); cost: about 5.3 MB of committed logos.
4. A PUT on a custom MCP connection (`catalogId` starting with `custom-`) is accepted only if that user already has the connection row; custom MCP PUT with `config` is 400; `headerName` without secret is 400; the private-host rule applies to the URL and `baseUrl`; connector tokens must be visible ASCII.
5. Skills have `logo` null (the UI draws a book icon) and description `by <author>`; the "at most 1% without logo" test counts integration, marketplace, mcp and connector only (1 387 entries; 11 lack a logo = 0.79%); the catalog entry named "v0" is kept; PNG-only rows get letter avatars; 14 entries reuse a same-service logo (4 by a hand-made name table: resend-email, fal, upstash-for-redis, context7).
6. The secrets module uses the published default secret only when `NODE_ENV` is `development` or `test`; any other environment without `AUTH_SECRET` throws "AUTH_SECRET is not set".
7. Dialog guard (Task 11/12): Escape, overlay and Cancel are ignored while any request is in flight (in-flight counter, not one boolean); a stale completion never closes or toasts for another entry's dialog.
8. Task 13: a production build to verify `outputFileTracingIncludes` was NOT run (it would overwrite the `.next` of the running dev server). Superseded by the final fix wave: `distDir` now follows `NEXT_DIST_DIR`, and a build into `.next-build` passed and traced the catalog JSON (see below). The setup guide for a new machine (`docs/SETUP.vi.md`) and `docs/plugins.md` were folded into Task 13.

## Final review of project 1 (2026-12-07)

Range b694c37..713864f. Verdict: **ready to merge with fixes** (no Critical). Every Important item and every recommended cheap item was fixed in one wave (details in the git-ignored `.superpowers/sdd/2026-12-06-plugins-platform/final-fix-report.md`; the commits are the durable record):

- **I1** environment variables report `status: "set" | "unreadable"` (test decryption, like connections); the dialogs show `Unreadable, replace it`; Replace repairs it (7766169, with B3: `upsertEnvVar` returns `updatedAt`, PUT no longer re-reads the list).
- **I3** shared isomorphic rules `src/lib/plugins/rules.ts` (private-host check, https URL rule, env name rule and limits, secret/URL/header/token/custom-id patterns, skill and ZIP limits) used by server and client; client API types are type-only re-exports of the server types; private-host hardening done once (all trailing dots; IPv6 parsed to hextets: ::/96 incl. IPv4-compatible, IPv4-mapped, NAT64 64:ff9b::/96 and 64:ff9b:1::/48, fc00::/7, fe80::/10, fec0::/10, ff00::/8; IPv4 adds 192.0.0.0/24, 198.18.0.0/15, 224.0.0.0/4, 240.0.0.0/4); message "must be a public https address" (e37b79b).
- **I4** tracing key `/api/plugins/**` plus `/plugins`; `distDir: process.env.NEXT_DIST_DIR || ".next"`; a production build (Next 16.4.6, Turbopack) into `.next-build` passed, and the `*.nft.json` of the catalog, connections/[kind]/[catalogId], connectors/[provider], skills/catalog/[catalogId] and env routes and of the /plugins page list all five `src/data/plugins/*.json` (639cc8e).
- **B1, B2, B5 to B8** logo cache one day plus stale-while-revalidate a week; per-user lists `private, no-store`; token length cap 66 000 in `decryptSecret`; whitespace-only `AUTH_SECRET` counts as missing; `maskSecret` removed; the loader rejects duplicate ids and non-https skill links and returns frozen entries; SVG logos scanned for owner details, orphan-logo test; Figma copy "Link your Figma account to HPT."; the prompt loads a 4 000-character content prefix (`listEnabledSkillsForPrompt`); skill timing bound 1 500 ms (fddf23d).
- **B4** NPM_RC masked while typing with a note, `autocomplete="new-password"` on secrets, fixed switch label `Enable <skill>`, byte counter, focus return with fallbacks, pre-hydration logo failure, always-mounted live region (1b32a7a).
- **I2, B9 to B11** docs corrected (no `hasSecret` in responses, symlinks not detected, quotas exceeded "by a few", tracing verified), upgrade note `npx -y pnpm@10.34.9 db:migrate`, `NEXT_DIST_DIR`, roadmap obligations for projects 2 and 3, this record.

State after the wave: `pnpm test` 868 passed / 9 skipped, `tsc` clean, `pnpm check` no errors (8 pre-existing warnings, 1 info).

### Still deferred (group C, deliberately not changed)

Next's 10 MB body buffering before the routes' own caps (`proxyClientMaxBodySize`; the files PATCH can be large); the per-process rate limiter and the global connector-validation cap; no DB CHECK constraints on kind/source; check-then-insert soft quotas (skills, variables, custom MCP); the offline sanitizer's rarely-hit gaps (control-character XML, extra filter primitives, `<a>` in `<text>`, `data:` ids); byte-identical light/dark logo pairs; Task 9 golden/property test gaps and the unreduced route budget; Task 10 aria-pressed filters, missing AbortController, trailing margin; Task 11 `updatedAt` ordering and component tests; Task 12 toast-before-mutate, dialog title change during a request, `formatDate` location, `locked` check, counter allocation; test-only hooks in production modules. Items of the list below that are neither fixed above nor named here also remain open.

## Deferred minor findings (triaged at the final review)

**Task 1 (loader, sanitizer).** Output can be malformed XML for control characters (NUL/C0, `&#1;`); some filter primitives are not allowlisted (feDropShadow, feMorphology, feComponentTransfer, feFunc*, attributes radius/mask-type); text inside an unwrapped `<a>` within `<text>` is dropped; ids containing `data:` are dropped; `xlink:href` kept without xmlns:xlink; duplicate ids not checked at load time (first wins); `skill` not tied to kind and `skill.href` not restricted to https; `serviceKeyOf` degrades for non-Latin names ("Ä" gives "", "Café" gives "caf": add NFKD and a fallback); cached entries are mutable by callers; one test misnamed; a stray `]]>` can survive CDATA unwrap (logo fails to render); logo folder not tied to entry kind.

**Task 2 (capture).** 92 of 186 light/dark pairs are byte-identical and 18 logos duplicated across kinds (about 313 KB): the normalizer could write `dark: null`; `normalize.mjs` prints a MODULE_TYPELESS_PACKAGE_JSON warning on every run; the owner-detail test omits `Connected`, scans only JSON/MD (not SVGs), has no orphan-logo assertion and no "v0 entry kept" assertion; PROVENANCE table omits connector; `rowLogos` complexity warning in the script.

**Task 3 (catalog API).** Logo `Cache-Control: immutable` for one year on unhashed names (a refreshed logo may never reach users: consider max-age=86400 with stale-while-revalidate); no `Cache-Control` on the authenticated API response (`private, no-store` optional); the tracing test is a config change-detector only; tracing never verified in a production build; NUL test double-encodes.

**Task 4 (secrets).** No length cap on the token before `split` in `decryptSecret` (add about 66 000 chars); whitespace-only `AUTH_SECRET` accepted (trim); `maskSecret` reveals 4 of 12 characters (raise the threshold to 16-20), slices UTF-16 units and throws TypeError on non-string; tests do not pin the truncated canonical tag check or `authTagLength`, the error-message test compares against "\0" when AUTH_SECRET is unset, `flipBit` flips only bit 0 of byte 0.

**Task 5 (tables).** No DB CHECK on kind/source (the API validates); `getConnection`/`deleteConnection` `kind` predicate untested; misplaced comment above `listConnections`; `updatedAt` tests use a 5 ms sleep; `ConnectionRow`/`SkillRow` include userId/ciphertext/content (API layer maps to summaries).

**Task 6 (connections, connectors).** `isPrivateHost` strips only one trailing dot (`https://localhost..` accepted) and misses IPv4-compatible `[::127.0.0.1]`, NAT64 `[64:ff9b::7f00:1]`, 192.0.0.0/24, 198.18/15, 224/4-240/4: stored-only today, but ANY future fetcher of MCP or baseUrl (project 3) must resolve DNS and re-check the resolved address; `saveConnection` discards the DB error (log only code/name); the 20-custom-MCP limit is check-then-insert (soft); in-memory per-process rate limiter with O(n) prune at 10 000 users; URL length cap checked before normalization; theoretical catalog-id collision with `custom-<uuid>`.

**Task 7 (env vars).** PUT re-reads up to 100 rows via `listEnvVars` to get `updatedAt` (a concurrent delete gives a 500; `upsertEnvVar` could use `.returning`); quota check loads the ciphertext just for existence; no direct tests of "A\n", %2e%2e, `__proto__` names; a 400/409 PUT still consumes a rate-limit slot.

**Task 8 (skills backend).** The stream loop stops at the first local SKILL.md (a second same-name entry later is never seen); `cleanText` truncates on UTF-16 units (lone surrogate possible) and the create route does not reject lone surrogates; invalid UTF-8 in the create body is replaced by U+FFFD (inconsistent with strict decoding elsewhere); unclosed front matter becomes the description; Next buffers up to 10 MB of request body before the route's 1 MiB cap (consider `experimental.proxyClientMaxBodySize` about 2 MB after checking no route needs more); a symlink-flagged SKILL.md entry is not detected (fflate hides attributes; nothing is followed or written), no CRC check; "Already connected" and the 50-skill limit are soft under concurrency (no unique key on catalogId); a heading of only closing hashes (`# #`) gives SkillFormatError (untested either way).

**Task 9 (prompt).** Route `assertMessageFits` uses the unreduced context budget (with 1 200 skill chars the history and files get squeezed; user message and path list still kept; documented); golden tests lack an oversized-user-message input and a non-default budget; budget property loop is thin (budgets 0..400, two benign skills, no hostile sweep, empty-name case untested); `MIN_CONTEXT_CHARS` floor test weak; no test for a deleted or missing chat returning no skills; excerpt truncation not word-aware.

**Task 10 (page shell).** Filter is a fieldset with aria-pressed buttons, not tablist/tab; a logo failing before hydration leaves an empty box (check `img.complete && naturalWidth === 0` in a ref); aria-live region mounted conditionally; no AbortController or unmount guard in catalog-section (harmless on React 19); trailing space-y margin with hidden sections; no component-level test of the fetch/cache state machine; row height (about 67 px) never compared pixel for pixel with v0.

**Task 11 (dialogs).** Custom servers reorder by `updatedAt` (no `createdAt` in `PublicConnection`); Chrome ignores `autoComplete="off"` on password fields (`new-password` discourages fill better); disabling inputs during submit drops focus to body; `useConnections().error` ignored (rows show Connect when loading fails); no component-level tests for forms (GET-submit guard, secret clearing, error display, `customMcpErrors`); the client does not mirror the 2 048-char URL limit; focus after Disconnect of a custom row falls to body.

**Task 12 (skills, connectors, env UI).** NPM_RC textarea shows its value while typing (a `_authToken=` line in clear text: mask with CSS or add a note); the enable-switch label flips ("Disable X" when on; the brief names a fixed `Enable <skill>`); `skill.href` rendered unsanitised (static server JSON: add a client https check); Unlink and env-delete toast shown before `mutate()`; ConnectorDialog title/body change during a request when the state flips; the skill content counter counts characters while the limit is bytes; `formatDate` imported from skill-dialogs.tsx into env-dialog.tsx (move to a lib); `submit()` handlers do not check `locked` (rely on the disabled button); Cancel looks enabled but is inert while another request runs; the counter is allocated every render (`useRef(createInFlightCounter()).current`); component race behavior and hook wiring covered only by the browser run, not by tests; the load-error banner with Retry was not exercised in the browser.

**Task 13 (verification).** The v0 tab was not available, so no pixel comparison with v0 was possible; `outputFileTracingIncludes` unverified in a production build; real `AUTH_SECRET` rotation, 409 and 429 were exercised only through in-page stubs.

## Environment notes

- Branch `feat/plugins-platform`, built on `feat/local-model-sandbox` (pull request #1, open, not merged). At Task 13 the remote `feat/plugins-platform` is still at 5d9446d: **push the branch before moving to another machine**; nothing from Task 5 onwards is on GitHub until then.
- The dev database `hpt` has the plugin tables only if `db:migrate` was run after Task 5; the test database `hpt_test` migrates itself through `resetDb()`.
- Ollama (`qwen2.5-coder:7b`), Docker, Postgres (`hpt-postgres`, port 5433) and the GitHub CLI are installed on the current machine. A throwaway local account used for browser checks exists in the dev database (there is no delete-account feature).
- The catalog capture needs the owner's v0 Plugins tab (see `scripts/plugin-catalog/README.md`); nothing else needs it.
- A new Windows machine: follow `docs/SETUP.vi.md`. The plugins documentation is `docs/plugins.md`.

## What remains

1. **Push and merge project 1** (the owner decides when): PR #1 (`feat/local-model-sandbox`) first, then `feat/plugins-platform`. After pulling, every install runs `npx -y pnpm@10.34.9 db:migrate`.
2. **Project 2** (connected services inside generated websites, browser-direct) and **project 3** (model tool use through MCP): each gets its own brainstorming, design, approval and plan. Intent and open questions are in `../specs/2026-12-06-plugins-roadmap.md`. Do not implement either before its design is approved.

## How to resume

1. Check out `feat/plugins-platform`; run `npx -y pnpm@10.34.9 install`, then `npx -y pnpm@10.34.9 test` (expect 868 passed, 9 skipped).
2. Read this file and the roadmap (it lists the obligations project 1 leaves to projects 2 and 3); then brainstorming for project 2.
