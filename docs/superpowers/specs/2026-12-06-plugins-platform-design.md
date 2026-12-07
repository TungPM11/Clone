# HPT Plugins platform (sub-project 1 of 3)

Date: 2026-12-06
Status: awaiting owner approval (builder check done)

This is sub-project 1 of three agreed with the owner:

1. **Plugins platform (this document):** a `/plugins` page that looks and behaves like the Plugins page of v0, with its own backend (catalog, connections, encrypted credentials, environment variables, skills).
2. Connected services inside generated websites (browser-direct access, public keys via `VITE_*`, in-chat service suggestions). Separate design later.
3. Model tool use through MCP (MCP client in the backend, tool-calling loop, capability flag). Separate design later.

Each later sub-project builds on the previous one. This document must not implement 2 or 3.

## Intent and why

HPT replaced the v0 Platform API with a local model and its own sandbox. The owner wants HPT to also offer what v0's Plugins page offers, with a backend of its own: a catalog of services to connect (1 348 "Vercel Connect" integrations, 21 Marketplace entries, 16 MCP servers), skills, connectors (GitHub, Figma) and environment variables. In the end (sub-projects 2 and 3) the model will read the chat request, suggest suitable services or MCP servers (for data: Neon when cheap, Supabase when quality matters), and use connected MCP servers to finish the website. Sub-project 1 builds the platform those two rest on: the page, the catalog, and the stored, encrypted connections.

The owner asked for the interface "exactly like" the v0 page, the same logos, and these behaviors: the five skills shown, the "Connect skill" menu with its three items, "Show more" **plus a "Show less"** (v0 has none), and the complete Vercel Connect catalog (the owner quoted 1 295, which is the page's own "remaining" counter; the measured total is 1 348, see below); Marketplace, Connectors, MCP and Environment Variables likewise complete.

## What the reference page does today (observed on the owner's open v0 tab, read-only)

- Header "Plugins" with filter tabs: All, Vercel Connect, Skills, Marketplace, MCP, Environment Variables. Sections in this order: **Vercel Connect**, **Skills**, **Marketplace**, **Connectors**, **MCP**, **Environment Variables**.
- **Vercel Connect (measured by expanding the whole list, read-only):** **1 348 unique entries in total.** It opens with **53 rows**: 5 featured (Slack, GitHub, Notion, Linear, Microsoft) followed by 48 alphabetical rows (0CodeKit ... Amara). The button reads "Show 24 more of N" where **N is the number of entries still hidden** (1 295 at the start, 1 271 after one click): each click adds 24 rows, and the last button reads "Show 23 more" (1 348 = 53 + 53 x 24 + 23). The "1 295" the owner quoted is therefore the hidden count, not the total. There is no "Show less". Row: logo, name, one-line description, "Connect". About 171 logos come as a light and a dark variant (1 519 images for 1 348 rows).
- Some services appear in more than one section, as separate entries: Slack, Notion, Linear (Vercel Connect and MCP); Algolia, Auth0, Clerk, Convex, Neon, Shopify, Stripe, Supabase (Vercel Connect and Marketplace); Contentful, Datadog, Granola, Hex, Mobbin, PostHog, Sanity, Sentry, Vercel, Zapier (Vercel Connect and MCP). Neon and Supabase, the services the owner named, are in both Marketplace and Vercel Connect.
- **Skills:** 5 rows (vercel-react-best-practices, web-design-guidelines, vercel-composition-patterns, next-best-practices, vercel-react-view-transitions), each "by vercel-labs - N installs" linking to skills.sh, with "Connect". A "Connect skill" dropdown with 3 items: **Create a skill**, **Import from ZIP**, **View all on skills.sh** (external link).
- **Marketplace:** 6 rows then "Show 15 more" (21 in total: Shopify, Algolia, Stripe, Amazon Aurora DSQL/PostgreSQL, DynamoDB, OpenSearch Serverless, S3 variants, Convex, Deep Infra, Resend email, Auth0, fal, Supabase, Neon, MongoDB Atlas, Clerk, Upstash Search, Upstash for Redis), each with "Connect".
- **Connectors:** GitHub ("Connected", "Your GitHub account <login> is linked...", "Manage") and Figma ("Paste links from Figma into v0.", "Upgrade to Connect").
- **MCP:** "Connect custom" button; 6 rows then "Show 10 more of 16" (16 in total: Vercel, Linear, Notion, Context7, Sentry, Zapier, Glean, Hex, Sanity, Granola, PostHog, Contentful, Mobbin, Slack, Nitrosend, Datadog), each "Connect".
- **Environment Variables:** two rows: "npm" (shared NPM_TOKEN / NPM_RC, "Learn more", "Manage") and "Environment Variables" ("Manage").
- Logos are small inline SVGs (data URIs); many come as a light and a dark variant (shown by theme).

## Goals

1. A `/plugins` page in the HPT app with the sections, order, filter tabs, rows, buttons and copy above, restyled to HPT's existing design system (burgundy theme), signed-in users only, and a "Plugins" entry in the main navigation.
2. A **complete catalog**: the same entries as the reference at capture time (Vercel Connect **1 348** including its 5 featured, Marketplace 21, MCP 16, Skills 5, Connectors 2, Environment Variable rows 2), with names, descriptions and **logos** (light/dark variants where the reference has them). Acceptance: expanding "Show more" until it disappears shows exactly the captured total, with no duplicates.
3. "Show more" works like the reference (Vercel Connect: 53 rows at first, then 24 more per click with the hidden-count label, the last click showing the remaining 23; Marketplace and MCP: 6 rows then all the remaining at once) and a **"Show less"** that collapses the section back to its initial rows.
4. A real backend with per-user storage:
   - **Connections:** Connect on any catalog entry opens a dialog to save a credential (API key or token, one secret field plus optional non-secret fields such as a base URL), stored **encrypted at rest** and never returned to the client after saving; the row then shows "Connected" with "Manage" (replace credential, Disconnect). "Connect custom" for MCP creates a custom MCP server entry (name, https URL, optional auth header name + secret).
   - **Connectors:** GitHub and Figma: the user pastes a personal access token; the backend validates it against the service's own API (fixed hosts only) and the row shows the linked account name.
   - **Environment variables:** per-user create / edit / delete with validated names, encrypted values, masked in the UI. The "npm" row manages `NPM_TOKEN` / `NPM_RC` entries.
   - **Skills:** Create a skill (name, description, instructions), Import from ZIP, Connect a catalog skill (its instructions are fetched from the skill's public source when connecting), enable / disable / delete. **Enabled skills influence generation**: their name, description and a capped excerpt are added to the model prompt (see Constraints).
5. The model prompt budget is protected: skills never push the user's message or project files out of the context beyond a fixed, configurable share.
6. Everything is covered by automated tests (catalog integrity, pagination, secrets, authorization, ZIP import, prompt injection of skills), and the owner can verify the page visually against v0 side by side.

## Non-goals (sub-projects 2 and 3, or never)

- Using a connection at generation time: no network access for generated sites, no CSP changes, no `VITE_*` injection into builds, no in-chat suggestions (sub-project 2). No MCP client, no tool-calling (sub-project 3).
- Real OAuth flows to third-party services (the owner can add them later; PAT/API-key paste only).
- Per-service credential forms (every catalog entry gets the same generic credential dialog).
- Paid plans or "Upgrade" gates (Figma shows "Connect" in HPT).
- Live syncing of the catalog with v0/Vercel (the catalog is a snapshot in the repository).
- Search box (the reference page has none); install counts updating live.
- Per-project (instead of per-user) variables or connections.

## Anti-goals (failures even if it "works")

- A credential or environment variable value ever appears in an API response after saving, a log line, an error message, a URL, or the browser's storage.
- One user reading or changing another user's connections, variables or skills.
- A UI that implies the model can already use a "Connected" service when it cannot: the page carries a single clear note that connections are stored for upcoming features (runtime access, agent tools) and that only skills currently affect generation.
- A ZIP or a fetched skill that can write files, escape its sandbox, exhaust memory, or inject unbounded text into the prompt.
- A skill (or a huge skill list) that silently removes the user's project files or message from the model's context.
- Copied catalog data containing anything beyond name, description, logo, ordering and the entry's own public link (no tracking identifiers, no user-specific data from the owner's v0 account such as the team name, email, "Connected" state).

## Constraints

- Extends the existing HPT app (Next.js 16, TypeScript strict, Drizzle + Postgres, biome, Vitest, pnpm via `npx -y pnpm@10.34.9`). Follow the existing patterns: `handleRoute`, `assertSameOrigin`, `requireUserId`, `HttpError`, Zod schemas, the test DB (`hpt_test`) helpers, the UI components in `src/components/ui`.
- Migrations are additive (new tables only).
- The prompt budget today is small (`MODEL_CONTEXT_CHARS`, default 6 000 characters for project files, history and the user message, sized for Ollama's 4 096-token default window). Skills get their own cap: `SKILLS_CHARS`, default **1 200** characters in total across enabled skills (names + descriptions first; excerpts only if room remains), configurable, never taking from the user's message. Full skill texts cannot fit a 7B model's window; this is documented, and sub-project 3 (tool use) is where on-demand full loading belongs.
- Secrets: AES-256-GCM with a per-record random IV, key derived (HKDF) from the server secret already used by the app (`AUTH_SECRET`), versioned ciphertext format so the key can be rotated later. Changing `AUTH_SECRET` makes existing secrets unreadable: the UI must show "Credential unreadable, re-enter it" instead of failing.
- Outbound requests from the server are limited to the two connector validations (GitHub, Figma API hosts) and the skill fetch (public repository raw content of the catalog entry's repository); no user-supplied URL is ever fetched in this sub-project. Time-outs and size caps on all of them.
- ZIP import: at most 1 MB compressed, 5 MB expanded, 200 entries; only `SKILL.md` (and optionally small text files) are read; no extraction to disk; zip-slip, symlinks and absolute paths ignored; at most one skill per ZIP.
- Catalog data lives in the repository as data files (not fetched at runtime) and is served by a paginated read-only API.
- The reference site's content is used at the owner's explicit request ("same logos", same entries). The data files carry a short provenance note (source, capture date) and nothing else from the owner's account.

## Approaches considered

### Catalog storage
- **A. Static JSON files in the repository plus a paginated read-only API (chosen).** No migration, simple, versioned in git, in-memory index is enough for sub-project 2's suggestions later. Cost: ~1.3k entries and logos in git.
- B. Import into a database table. Searchable in SQL, but needs migrations and a seed step for no benefit now. Rejected.
- C. Fetch the catalog live from v0/Vercel. Violates "backend of our own" and breaks offline. Rejected.

### Logos
- **A. One SVG file per logo (light and dark variants where they differ) under `public/`, referenced by path (chosen).** Cached by the browser, API stays small.
- B. Inline SVG data URIs inside the catalog JSON. Bloats every API page. Rejected.
- C. Letter avatars only. Rejected by the owner ("use the logos").

### Credential dialog
- **A. One generic dialog for every catalog entry (chosen).** Same behavior everywhere, no per-service research.
- B. Per-service forms and OAuth. Unbounded work; deferred.

### Skills in the prompt
- **A. Names + descriptions + a capped excerpt, within a separate small budget (chosen).** Fits a small context; honest about the limitation.
- B. Inject the full instructions. Impossible with the current 6 000 character budget; revisit when the model or context grows (the budget is configurable).
- C. On-demand loading by the model. Needs tool use; belongs to sub-project 3.

### Capturing the catalog from the reference
- **A. Extract it once from the owner's open v0 tab (the owner's own signed-in session), as a build-time data capture, then commit the data (chosen).** Run by the implementer with the browser tools: click "Show more" until the section is exhausted and serialize name, description, logo (light and dark), the featured flag and order. The data volume (logos about 2 MB) is too large to pass through the model context in full: the capture must move it to disk without printing it (for example by a local receiver on 127.0.0.1 or by chunked downloads), and must not send it to any remote host.
- B. Hand-typed/partial catalog. Cannot reach 1 295. Rejected.

## Decided by the owner

- Three sub-projects in the order: Plugins platform, connected services inside generated sites (browser-direct), MCP tool use.
- The page must be exactly like v0's, with the same logos and the same complete lists, plus "Show less", backed by a backend of HPT's own.
- Generated sites will call connected services directly from the browser (sub-project 2).
- The model will later suggest services/MCP from the chat request and use MCP tools (sub-projects 2 and 3).

## The author's calls (not decided by the owner)

- Credential dialog is generic (one secret + optional base URL); GitHub/Figma connectors by pasted token validated against the service API; no OAuth in this sub-project.
- Catalog skill "Connect" fetches `SKILL.md` from the skill's public GitHub source at connect time; failure shows an error and the user can still "Create a skill".
- Skills share a `SKILLS_CHARS` budget (default 1 200) separate from the project context.
- Per-user scope for everything; one page, one route (`/plugins`), "Plugins" added to the main navigation; the filter tabs filter sections client-side.
- Environment variables are global per user in this sub-project; the "npm" row stores `NPM_TOKEN`/`NPM_RC` but builds cannot use them (the sandbox has no network): the row says so.
- Figma shows "Connect" (no plans in HPT), GitHub shows "Connect" until linked.
- A short note on the page states what connections do and do not do yet.
- Page size and initial row counts are the measured ones: 53 initial rows for Vercel Connect (5 featured + 48) and +24 per click, 6 initial rows for Marketplace and MCP.
- **Capture is the first, gated task of the plan** and runs while the owner's v0 tab is open in the in-app browser (the owner keeps it open). It writes to disk incrementally, so a failure part-way is resumable. If the tab is gone when the plan runs, everything else is built against a small fixture catalog (same schema) and the capture is re-run later; the integrity test then checks the committed catalog's count against a recorded expected total.
- **Connections are independent per catalog entry** (key: user, kind, catalog id; a custom MCP gets a generated id). The same service listed in two sections can be connected twice with different credentials. To prepare sub-project 2, each catalog entry also carries a normalized `serviceKey` (for example `neon`, `supabase`) so entries of one service can be linked later.
- **Environment variable screens:** the "npm" row manages exactly `NPM_TOKEN` and `NPM_RC`; the "Environment Variables" row manages every other variable (those two names are hidden there and reserved). Names must be valid environment variable names; the builder defines the exact rule.
- **Logos:** an entry whose logo is missing or fails sanitization shows a letter avatar; the integrity test lists such entries and fails if more than 1% of entries lack a logo. Captured SVGs are **sanitized before commit** (remove `<script>`, event-handler attributes, `foreignObject`, external references, `@import`, `javascript:` URLs; keep `<style>` with media rules) and `/plugin-logos/*` is served with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`.

## Left to the builder

- Exact table columns and indexes, Zod schemas, API paths and response shapes.
- Component structure, dialogs and responsive layout, as long as the page matches the reference's structure and HPT's design system.
- The capture method details and the logo file naming, the dark/light handling, and dedupe rules.
- How the skill source of a catalog skill maps to its public repository path.
- Test layout; at least: catalog integrity (counts, uniqueness, every logo file exists), pagination boundaries, "Show less", encryption round trip and tamper detection, authorization isolation between users, ZIP edge cases (zip-slip, bombs, oversized, missing SKILL.md), skills budget in `buildTurns`, secrets never serialized in any API response.

## Risks

- Size of the data and logos in git (about 2-3 MB) and the licensing of third-party logos and descriptions (shown to identify services; the owner accepted this).
- The reference page may change; the snapshot date is recorded.
- Skills cannot meaningfully carry long instructions to a 7B model; their effect will be modest until the context or model grows.
