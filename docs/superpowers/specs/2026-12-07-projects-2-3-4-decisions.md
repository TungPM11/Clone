# Projects 2, 3 and 4: owner decisions and handoff (2026-12-07)

Status: **decisions recorded, designs NOT written yet, nothing approved for building.** This file is the handoff for the next Claude session (the previous one was running out of usage limit). It supersedes nothing: read it together with `2026-12-06-plugins-roadmap.md` (intent and constraints) and `../plans/2026-12-06-plugins-platform-progress.md` (what project 1 delivered). The owner writes Vietnamese; reply in Vietnamese. Owner preferences: visible progress (keep the in-app task list in step), explicit approval before designs/plans/pushes, never push or install big things unasked.

## Required process (do not skip)

For each project: brainstorming skill (ask the owner the few open questions below, one at a time) -> design doc in `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` -> builder check by a fresh subagent -> **owner approves the design** -> writing-plans -> subagent-driven development (implementer per task, independent review, fix loop, ONE final whole-branch fix wave). Pnpm only as `npx -y pnpm@10.34.9`. Order: 2, then 3, then 4 (the owner may reorder 4; ask).

## Cross-cutting: model providers must be pluggable

The owner will replace the local model (qwen2.5-coder:7b on Ollama) later. Owner decision: build a **provider mechanism** so a model can be added or replaced without touching the generation flow: a registry of model providers (id, OpenAI-compatible base URL, model name, declared capabilities such as `tools`, `contextChars`, `suggestions`), chosen by configuration (env today, a settings UI possible later). `src/server/hpt/model.ts` and `limits.ts` are where the current model and prompt budget live. Capabilities replace the idea of a single `MODEL_TOOLS` flag: `MODEL_TOOLS=1` may remain as an override, but the capability belongs to the provider entry. Models without `tools` keep today's text file-block protocol.

## Project 2: suggestions in chat, then connected services in generated sites

Decisions made by the owner:
1. **First deliverable (option C): in-chat suggestions.** Making generated sites call services directly from the browser (CSP allowlist from connected services only, `VITE_*` build-time public keys, Supabase as the first example; Neon only after verifying it offers a browser-usable HTTP API) is a **second step** of project 2 with its own design.
2. **Timing (option B): suggestions appear BEFORE the site is generated.** HPT reads the request, shows suggestion cards, the user connects (or skips), then generation runs knowing the connected services. If the request needs no service, no card and generation starts immediately (this last point is the previous session's call).
3. **Cards are stored per chat message** (survive reload, with states such as pending / connected / skipped). Needs a persistence place in the DB.
4. **Connect happens in a dialog inside the chat** (reuse the Plugins page dialogs), not by leaving the chat.
5. **Sign-in through the provider (Google etc.):** the owner wants "log in with Google and HPT creates the account/project automatically". HPT cannot log in to Google for the user. The real flow is the provider's own OAuth: popup to the provider's sign-in (the user picks Continue with Google there), the provider gives HPT a scoped token stored with the existing AES-GCM secrets, HPT then creates the project via the provider API and reads the public key. HPT never sees the Google password. Needs HPT registered as an OAuth app per provider, so check each provider's real OAuth/API (Supabase, Neon) before promising; providers without it keep paste-the-key. **Previous session's call, not yet confirmed by the owner:** implement this OAuth module in project 2 for Supabase and Neon first, as a reusable module that project 3 (MCP OAuth) reuses. Ask the owner to confirm (option B was: leave OAuth to project 3, project 2 only pastes keys).
6. **Candidate selection:** the server shortlists 3 to 5 catalog entries by keywords (the catalog has 1 348 integrations; it cannot fit in the prompt), then the model picks and writes one line of reason. The owner expects the future (stronger) model to propose more candidates, so shortlist size and the model's role must be configurable per provider capability.
7. Catalog data and helpers already exist: `src/server/plugins/catalog.ts`, entries have a `serviceKey`; connections/env/skills are per user; env values have an `unreadable` status that consumers must handle; `isPrivateHost` and shared rules live in `src/lib/plugins/rules.ts`.

Still open for the design (ask only if needed): what the card shows when a service cannot be used from a browser; how suggestions share the 6 000-character prompt budget; how the in-chat OAuth popup returns (redirect URI for dev `http://localhost:3000`, production domain later).

## Project 3: model tool use through MCP

Decisions made by the owner:
1. Read-only tool calls run automatically; calls that create/edit/delete need the user's approval first (a card in the chat); Stop cancels tool calls.
2. **Future templates:** the owner plans a Templates section; the model will first create a ready interface from a template close to the request, and state-changing tool actions then happen when the user chats afterwards. Design the tool loop so it works inside a normal chat turn after a template-based first generation (do not assume tools are used during the very first generation).
3. Tools are enabled by provider capability (see cross-cutting section), not by a hard-wired model name. Current 7B keeps the text protocol and gets only suggestions.
4. Obligations from project 1: any fetch of a stored MCP URL or `baseUrl` must resolve DNS, re-check the resolved address against a complete private-range list (the in-repo `isPrivateHost` is syntactic and lets some IPv6-embedded-IPv4 forms through: 6to4 `2002::/16`, Teredo `2001::/32`, `::ffff:0:0:0/96`, doc ranges) and refuse redirects to private hosts. MCP OAuth reuses project 2's OAuth module.
5. Still to settle in the design: transport (streamable HTTP versus SSE), credential injection per server, persistence of tool results in the chat, result size limits, time-outs, how `tools` is sent to an OpenAI-compatible endpoint (Ollama today).

## Project 4 (new, requested 2026-12-07): Publish and visual Edit, like v0

Reference screenshots (copied from the owner's message, order as sent): `assets/v0-publish-edit/ref-4.png` to `ref-10.png`. They show v0's own UI; HPT must reproduce the behavior with its own backend. The owner describes:
- **Layout (image 1):** left sidebar (New Chat, Search, Projects, Chats, Plugins, Design Systems, Templates, Drafts, Projects), chat column in the middle, and the right side with an `App Preview` tab plus a viewport/URL bar and the live preview. Top right: avatar, `...` menu, `Publish` button, later a `main` branch button.
- **Publish, first click (image 2):** a popover `Create project` with `Project name` (pre-filled from the chat title, e.g. `profilio`; hint "Used as your Vercel project name") and a `Continue` button. In HPT the project name is HPT's own project record (no Vercel).
- **After Continue (image 3):** popover `Publish` with `Visibility` (default `Anyone with the URL`), `Domains` (a generated domain, `Edit`, and `Add Domain`), and a `Publish` button. The sidebar then lists the project under Projects and the chat under it.
- **Visibility menu (image 4):** Public (anyone with the URL can view), Everyone in your team, Team or password, Password Protected. Team options are greyed out for a single user; Public and Password Protected are the realistic ones for HPT.
- **Add Domain:** opens a separate setup page. **Not now: the owner defers it.**
- **Edit button (below Publish):** hover shows a tooltip `Annotate and Design - Select, comment, and screenshot` (image 5). Click turns Edit on (image 6): a right panel with tabs `Edit`, `Theme`, `Layers`, hints `Click to select element`, `Drag to screenshot area`, `Ctrl/Alt + Drag to move element`; in Edit mode elements of the preview get a blue outline on hover/selection (image 7). Clicking an element (image 8/9) shows a tag chip (e.g. `img`), a small toolbar (replace image, fit `Cover`, delete), a `Describe a change` box with `Add comment`, and a Typography section (Font, Size, Weight, Style, Line Height, Letter Spacing, Alignment, Case, Decoration) plus undo/redo/reset/preview icons at the bottom.
- **Theme and Layers tabs:** the owner offers to log in to the v0 UI so the next session can inspect them in the browser (ask, do not log in on their behalf; they must sign in themselves in the in-app browser).

Scope questions to ask in the brainstorming (not yet asked): what "Publish" produces for HPT (a hosted copy of the built `dist` served by HPT under its own domain/path, versus export only); how a published site is served and isolated from the app origin (the preview already runs on a separate origin with a strict CSP: see `src/server/preview/proxy-preview.ts`); how Edit changes are applied (direct source edits through the DOM element to source mapping versus sending the comment to the model); and the split into sub-steps (Publish first, Edit later is the recommendation).

## Where things stand

- Branch `feat/plugins-platform` (project 1, finished, final review approved) is pushed to GitHub; no PR yet for it; PR #1 (`feat/local-model-sandbox`) is still open and unmerged. Ask the owner before merging or opening PRs.
- Owner's dev server runs on http://localhost:3000 (started by Claude; do not kill it; it needs a restart to pick up config changes).
- Next action for the next session: read this file and the roadmap, ask the owner the open questions (one at a time), then write the three designs.
