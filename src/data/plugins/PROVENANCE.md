# Plugin catalog provenance

- **Source:** the Plugins page of v0 (`https://v0.app/<team>/plugins`), read in a signed-in browser tab, every "Show N more" list expanded.
- **Capture date:** 2026-12-06.
- **How:** read-only DOM extraction, then `scripts/plugin-catalog/normalize.mjs` (see `scripts/plugin-catalog/README.md`).

## Captured

| Kind (file) | Section on the page | Entries |
| --- | --- | --- |
| `integration.json` | Vercel Connect (first 5 are the featured rows) | 1348 |
| `marketplace.json` | Marketplace | 21 |
| `mcp.json` | MCP | 16 |
| `skill.json` | Skills | 5 |

Per entry only: name, description, logo (light/dark SVG, sanitized), featured flag, order, and for skills the author, install count (as shown on the page), skills.sh link and source path. Descriptions that mentioned "v0" say "HPT" instead.

Logos are served from `public/plugin-logos/<kind>/<id>.<light|dark>.svg`. Every SVG went through `sanitizeSvg`; 11 entries have no usable logo and show a letter avatar. Marketplace and MCP rows whose logo on the page is a PNG reuse the same service's SVG logo from the Vercel Connect list. Other PNG-only rows show a letter avatar. Skills have no logo (the page shows a generic book icon, which the UI draws itself); their description is the page's "by <author>" line.

## Written by hand (not captured)

- `connector.json`: GitHub ("Link your GitHub account to HPT.") and Figma ("Paste links from Figma into HPT."); only their logos come from the page. The page's connector text is specific to the signed-in account and is not stored.
- The two Environment Variables rows (npm, Environment Variables) are UI copy, not catalog data.

No account-specific data (team name, user name, e-mail, connection state, plan prompts) is stored.

## Ownership

Names, descriptions and logos belong to their respective owners. They are shown only to identify the third-party services.
