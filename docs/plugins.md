# Plugins

> **Upgrading:** after pulling this feature, run
> `npx -y pnpm@10.34.9 db:migrate` (the Plugins page needs the new tables).

The **Plugins** page (`/plugins`, "Plugins" in the main navigation, signed-in
users only) lets you keep a catalog of services, credentials, environment
variables and skills for your account. It looks like the Plugins page of v0, but
it runs entirely on HPT's own backend: nothing is read from or sent to v0.

## What it does today

| Area | What you can do | Affects generation today? |
|---|---|---|
| **Vercel Connect** (1 348 entries) | Browse, `Connect` with a credential (one secret field plus optional non-secret fields such as a base URL), `Manage` (replace the credential, `Disconnect`) | No, stored only |
| **Marketplace** (21), **MCP** (16) | Same as above; MCP also has `Connect custom` (name, `https://` URL, optional header name plus secret) | Only `Connect custom` servers (see [Tools from custom MCP servers](#tools-from-custom-mcp-servers)); catalog entries are stored only |
| **Connectors** (GitHub, Figma) | Paste a personal access token; the server checks it against the service's own API and shows the linked account name | No, stored only |
| **Environment Variables** | `npm` row (`NPM_TOKEN` / `NPM_RC`) and a general variables dialog; values are encrypted | No, stored only (the build sandbox has no network) |
| **Skills** | `Create a skill`, `Import from ZIP`, connect one of 5 catalog skills (its `SKILL.md` is fetched from GitHub), enable, disable, delete | **Yes**: enabled skills are added to the model prompt (see [Skills in the prompt](#skills-in-the-prompt)) |

The page carries one note that says the same. Each list shows a
first set of rows with `Show N more` buttons (Vercel Connect: 53 rows, then 24
per click; Marketplace and MCP: 6 rows, then the rest) and a `Show less` that
collapses it again. The tabs at the top (All, Vercel Connect, Skills,
Marketplace, MCP, Environment Variables) filter the sections in the browser.

## The catalog snapshot

The catalog is a committed snapshot, not a live feed.

- Data: `src/data/plugins/{integration,marketplace,mcp,skill,connector}.json`
  and `src/data/plugins/PROVENANCE.md`; logos: `public/plugin-logos/<kind>/`.
- Counts at capture (2026-12-06): Vercel Connect **1 348** (the first five,
  Slack, GitHub, Notion, Linear and Microsoft, are featured), Marketplace **21**,
  MCP **16**, Skills **5**, Connectors **2**. Only name, description, logo,
  order and public links are kept: no account data of the person who captured it
  (the data tests grep for team name, e-mail and connection state).
- Every entry has a normalized `serviceKey`, so the same service listed in
  several sections can be linked later.
- **Logo policy.** Every captured SVG is sanitized before it is committed:
  no `<script>`, event handlers, `foreignObject`, external references,
  `@import` or `javascript:`; `<style>` with media rules is kept so light and
  dark variants work. The cap is 128 000 characters per logo. `/plugin-logos/*`
  is served with `X-Content-Type-Options: nosniff` and
  `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`
  and cached for a day (`stale-while-revalidate` a week).
  An entry without a usable logo (11 of 1 387 non-skill entries, mostly
  PNG-only sources) shows a letter avatar; skills show a book icon. Logos load
  lazily: the first page load requests only the logos near the top (17 in the
  last check), not all of them.
- **Refreshing it.** The snapshot was taken read-only from a signed-in v0
  Plugins tab and normalized by `scripts/plugin-catalog/normalize.mjs`. The full
  procedure, rules and checks are in
  [`scripts/plugin-catalog/README.md`](../scripts/plugin-catalog/README.md).
  After a refresh, update the expected counts in the catalog tests.
- Third-party names, descriptions and logos are shown only to identify the
  services.

## Data and privacy

Everything is stored in your PostgreSQL database, per user; one user never sees
another user's rows (all queries are scoped by the signed-in user id and the
tables cascade on user delete).

- `plugin_connections`: which catalog entry (or custom MCP server) you
  connected, non-secret settings (such as a base URL or header name) and the
  encrypted secret.
- `env_variables`: name plus encrypted value.
- `skills`: name, description, the `SKILL.md` text, source (created, ZIP, catalog)
  and the enabled flag. Skill text is **not** encrypted; do not put secrets in a
  skill.

**Encryption.** Secrets (connection credentials, connector tokens, variable
values) are encrypted with AES-256-GCM, a random IV per record and a key derived
with HKDF-SHA256 from `AUTH_SECRET`; the stored format is versioned (`v1.`).

**`AUTH_SECRET` matters.** If you change or lose it, saved credentials can no
longer be decrypted. The page does not fail: the API reports such rows with
`status: "unreadable"` (connections, connector tokens and environment
variables alike). Connections show `Re-enter credential` (connectors `Re-enter token`; an `Unreadable`
badge in `Manage`), variables show `Unreadable, replace it`; replacing the
value (`Manage` > replace, or `Replace` on the variable) fixes the row. In
development, a published default secret is used when `AUTH_SECRET` is unset (or only whitespace); any
other environment without `AUTH_SECRET` refuses to encrypt. Set a real secret
before saving real credentials, and keep it.

## Security notes

- **Secrets are write-only.** No API returns a saved secret, a mask derived from
  it or anything else computed from it: connections carry only
  `status: "connected" | "unreadable"`, variables `status: "set" | "unreadable"`
  and a constant `********`. Secrets are never logged and never placed in URLs
  or error messages. The per-user lists are sent with
  `Cache-Control: private, no-store`.
- **Outbound requests** are limited to: `https://api.github.com/user` and
  `https://api.figma.com/v1/me` (connector token checks), and
  `https://raw.githubusercontent.com/...` (fetching a catalog skill's
  `SKILL.md`). All have a 10 second timeout and a size cap. The only URL typed by
  a user that is ever fetched is a custom MCP server's, during reply generation
  and only with `MODEL_TOOLS=1`.
- **Custom MCP URLs and integration base URLs** must be public https addresses:
  `https://`, no credentials or fragment, and not a private or local host
  (`localhost`, `*.localhost`, `*.local`, `*.internal`, single-label names,
  private, loopback, link-local, CGNAT, benchmarking, multicast and reserved IPv4
  ranges, and the matching IPv6 ranges including IPv4-mapped, IPv4-compatible,
  IPv4-translated, NAT64, 6to4 and Teredo forms; trailing dots are ignored). The rule lives in
  `src/lib/plugins/rules.ts` and is shared by the server and the browser
  pre-check. Before connecting to an MCP server the connection itself resolves
  the name, refuses it if any answer is private, and never follows redirects
  (`src/server/plugins/safe-fetch.ts`).
- **ZIP import** reads `SKILL.md` only, in memory (nothing is extracted to disk),
  at most one skill per ZIP; entries with absolute paths, drive letters,
  backslashes or `..` segments are ignored. Symlinks are not detected (the ZIP
  library does not expose file attributes), which is harmless: nothing is ever
  written to disk, and a symlink entry named `SKILL.md` would only be read as
  markdown text (its link target). Size limits are below.
- **Rate limit.** Plugin writes are limited to 60 per user per minute. The
  counter is in memory, per server process: it resets on restart and is not shared
  between processes. It guards against runaway clients, it is not a quota.
- Quotas (skills, variables, custom MCP) are checked before insert, so
  simultaneous requests can exceed them by a few.

## Limits

| Item | Limit |
|---|---|
| Skills per user | 50 |
| Skill content | 100 KB (102 400 bytes) |
| Environment variables per user | 100 |
| Environment variable value | 8 KB (8 192 characters) |
| Variable name | `^[A-Za-z_][A-Za-z0-9_]{0,127}$` |
| Custom MCP servers per user | 20 |
| Credential (secret) length | 4 096 characters |
| ZIP import | 1 MiB compressed, 5 MiB expanded, 200 entries |
| Catalog skill fetch | 200 KB |
| Plugin writes | 60 per minute per user per process |

## Skills in the prompt

Enabled skills are added to the model's system prompt by name and description;
a short excerpt of the instructions follows only if room remains. The total is
`SKILLS_CHARS` characters (default **1 200**, `0` disables skills, maximum
`20000`), set in `.env.local`. The user's message is never reduced for skills.

**Interplay with `MODEL_CONTEXT_CHARS`.** The characters skills use are taken
from the project-context budget (`MODEL_CONTEXT_CHARS`, default 6 000), so the
whole prompt stays inside the model window. With the default 1 200, up to 1 200
of the 6 000 characters go to skills and history and file contents are squeezed
by that much. The check that rejects a too-long message still uses the unreduced
budget. If you use many skills, raise `OLLAMA_CONTEXT_LENGTH` and
`MODEL_CONTEXT_CHARS` together (see [local-model-setup.md](local-model-setup.md)).
A 7B model with a 4 096-token window cannot follow long instructions, so the
effect of skills is modest today.

## Tools from custom MCP servers

Set `MODEL_TOOLS=1` in `.env.local` when the model can call tools (check with
`ollama show <model>`). Then, before each reply, the server connects to your
custom MCP servers (Streamable HTTP) and offers the model their tools. Each call
shows one line in the chat. Without `MODEL_TOOLS=1` nothing is contacted; the
model is only told the server names and that it cannot call them.

- Only tools the server marks `readOnlyHint: true` are offered. That mark is the
  server's own claim: connect servers you trust.
- The secret is sent as `Authorization: Bearer <secret>`, or as the value of your
  header name. It is removed from tool results.
- Limits: 8 tools and 2 000 characters of definitions, 3 rounds and 6 calls per
  reply, 10 s to connect and list, 20 s per call, 2 000 characters per result and
  3 000 per reply. Definitions and 3 000 characters are taken from
  `MODEL_CONTEXT_CHARS`, so raise it (with Ollama's window) when using tools.
- Tool results are untrusted text. The model is told not to follow instructions
  in them, but a small model may still do so.
- A server that fails or whose secret cannot be read is skipped with a note.
- Not supported: OAuth, the old SSE transport, tools that write, approval buttons.

The model sits behind `src/server/hpt/model-gate.ts` and plugins behind
`src/server/plugins/tools.ts`, so changing `MODEL_NAME` or `MODEL_BASE_URL` to
another OpenAI-compatible model needs no code change.

## Known limits

- **No OAuth.** Connections use a pasted credential in one generic form; there
  are no per-service flows and no "Sign in with ..." buttons.
- **Most connections are not used yet.** Only custom MCP servers reach the
  model; connected services, catalog entries, connectors and variables are stored
  for later projects. See
  [`superpowers/specs/2026-12-06-plugins-roadmap.md`](superpowers/specs/2026-12-06-plugins-roadmap.md).
- **Prices and plans are not modeled.** Figma shows `Connect` (v0 showed
  `Upgrade to Connect` for an account without the plan).
- **File tracing.** `next.config.ts` sets `outputFileTracingIncludes` for
  `/api/plugins/**` and `/plugins` so the catalog JSON (read through a
  computed path) is shipped in standalone or serverless builds. Verified in a
  production build on 2026-12-07: the traces of the catalog, connections,
  connectors and skill-catalog routes and of the `/plugins` page list
  `src/data/plugins/*.json`.
- **Isolated builds.** `next build` writes to `NEXT_DIST_DIR` when set
  (default `.next`), so a production build can run next to `next dev`
  without touching its folder: `NEXT_DIST_DIR=.next-build node
  node_modules/next/dist/bin/next build` (PowerShell:
  `$env:NEXT_DIST_DIR=".next-build"` first). Next then adds
  `.next-build/...` entries to `tsconfig.json` and points `next-env.d.ts` at
  them: revert both afterwards (`git checkout tsconfig.json`; restore
  `next-env.d.ts` to `.next/dev/types/...` or restart `next dev`) and delete `.next-build`.
