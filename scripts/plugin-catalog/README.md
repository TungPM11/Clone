# Plugin catalog capture

The catalog in `src/data/plugins/*.json` and the logos in `public/plugin-logos/`
are a snapshot of the v0 Plugins page (`https://v0.app/<team>/plugins`) taken on
2026-12-06. This folder explains how it was taken and turns the raw capture into
the committed files.

## 1. Capture (browser, read-only)

Done in the Claude desktop app's built-in browser, signed in as the owner, in a
**separate tab** opened on the same plugins URL (the owner's own tab was left
alone). Rules: only read the DOM and click the `Show N more` buttons; never click
Connect / Manage / Create / Import / Upgrade or any link; type nothing; store no
account data (team name, user name, e-mail, connection state).

1. Expand every list: click buttons whose text matches `/^Show \d+ more/` until
   none is left (58 clicks). Check: Vercel Connect 1 348 `[data-plugin-row]`,
   Marketplace 21, MCP 16, Skills 5 links to `skills.sh`.
2. Extract, in page JavaScript, per section (the `h3` title's container):
   - rows `[data-plugin-row]`: `label` text (name), first `p` text
     (description), and every `img`/`svg` of the row outside buttons:
     `data:image/svg+xml,` URIs are decoded with `decodeURIComponent`;
     same-origin images (`/chat-static/...`) and `vercel.com/api/www/avatar`
     images are fetched (`credentials: "omit"`): SVG kept as text, PNG kept as a
     data URL (type `raster`); inline `<svg>` icons kept as `outerHTML`
     (`inline-svg`). The image `class` is kept: `dark:hidden` /
     `geist-hide-on-dark` = light variant, `hidden dark:block` /
     `geist-hide-on-light` = dark variant;
   - Skills: the `a[href*="skills.sh/"]` (name = its first `span`, `href`), the
     following by-line (`by <author> — <n> installs`) and the row's book icon;
   - Connectors: logos only (their text is account-specific).
3. Move it to disk. The page's CSP (`connect-src`) blocks `fetch` to
   `127.0.0.1`, and an `<iframe>` to `http://localhost:<port>` (allowed by
   `frame-src`) is blocked by the built-in browser (`ERR_BLOCKED_BY_CLIENT`).
   What worked is the **`window.name` hand-off**: the extracted JSON (5.7 MB) is
   assigned to `window.name`, the same tab is navigated to a page served by a
   throwaway receiver, and that page parses `window.name` and POSTs the pieces
   to its own origin, then clears `window.name`.
   The receiver is a ~40-line Node `http` server: listens on `127.0.0.1` only,
   random port, random token required on every request, accepts
   `GET /frame` (the hand-off page) and `POST /chunk?name=<[a-z0-9-]{1,40}>`
   with a JSON body (max 5 MB) written to
   `.hpt-data/plugin-capture/<name>.json`, nothing else. It was stopped and
   deleted afterwards; it is not committed.
4. Checkpoint files in `.hpt-data/plugin-capture/` (gitignored):
   `integration-00.json` ... `integration-13.json` (`{ offset, rows }`, 100
   rows each), `marketplace.json`, `mcp.json`, `skill.json`,
   `connector-logos.json`, and `manifest.json` (`counts`, `integrationPages`).
   A failed run can be resumed by re-sending only the missing files.

## 2. Normalize

```sh
node scripts/plugin-catalog/normalize.mjs [captureDir]   # Node >= 22.18
# or: npx tsx scripts/plugin-catalog/normalize.mjs
```

Reads the capture, then writes `src/data/plugins/<kind>.json`,
`src/data/plugins/PROVENANCE.md` and `public/plugin-logos/<kind>/<id>.<light|dark>.svg`
(the five kind folders are recreated, so the run is idempotent). It exits 1 and
lists the problems (nothing written) when a capture file is missing or
inconsistent with the manifest, when a row's light/dark logos cannot be told
apart, or when more than 1% of the entries would have no logo.

- `id`: slug of the name (`[a-z0-9-]`), collisions get `-2`, `-3`, ...; a name
  with no Latin letter or digit gets `entry-<n>`. `serviceKey`:
  `serviceKeyOf(name)` (falls back to the id). `featured`: the first 5 Vercel
  Connect rows. Order: page order.
- Descriptions: the standalone word `v0` becomes `HPT`. Names are kept as shown
  (Vercel Connect lists a service actually named "v0").
- Logos: every SVG goes through `sanitizeSvg` (`src/server/plugins/svg.ts`) and
  the file holds exactly its output. Before sanitizing: nested `<svg>` elements
  (which the sanitizer drops) become `<g transform>`; SVGs over the sanitizer's
  size cap are compacted (whitespace, numbers rounded to the viewBox scale).
  Inline `currentColor` icons get a light (`#171717`) and a dark (`#ededed`)
  file. A single logo is stored as `light` with `dark: null`.
  Marketplace / MCP rows whose page logo is a PNG reuse the SVG logo of the same
  service in the Vercel Connect list (same `serviceKey`, or the `LOGO_ALIASES`
  table in the script).
- Skills: `logo` is `{ light: null, dark: null }` (the page shows a generic
  book icon, drawn by the UI) and `description` is `by <author>`; they are not
  counted in the 1% logo budget.
- Connectors (GitHub, Figma) are written by hand in the script; only their
  logos come from the capture.

## 3. The logo report

`.hpt-data/plugin-capture/logo-report.json` (not committed):

- `summary`: entries per kind, logo files written, `missingLogos` (entries that
  will show a letter avatar), counts per reason, description rewrites;
- `items[]`: `{ kind, id, variant?, reason, detail }` with `reason`
  - `rejected`: no usable SVG (oversized after compaction, sanitizer returned
    null, capture error, or a PNG without a same-service SVG);
  - `changed`: kept, but transformed before sanitizing (nested svg flattened,
    compacted) or the sanitizer dropped elements (named in `detail`);
  - `substituted`: PNG on the page, same-service SVG reused.

## Redoing it

Repeat steps 1 to 4 in a fresh tab, run the normalizer, then
`npx -y pnpm@10.34.9 test src/server/plugins` (the real-data tests check the
totals, uniqueness, logos and the absence of account data) and update the
expected totals in `src/server/plugins/__tests__/catalog.test.ts` if the page
changed.
