# Plugins roadmap: sub-projects 2 and 3 (to be designed after sub-project 1)

Date: 2026-12-06. Status: **not designed yet**. This file keeps the owner's intent so a new session can start the design (brainstorming, then design doc, then plan) without the original conversation. Sub-project 1 (the Plugins platform) is specified in `2026-12-06-plugins-platform-design.md` and planned in `../plans/2026-12-06-plugins-platform.md`; its progress is in `../plans/2026-12-06-plugins-platform-progress.md`.

## What the owner wants overall

HPT should offer what v0's Plugins page offers, with a backend of HPT's own, and then use it for generation: the model **reads the request in the chat and suggests services and MCP servers** that would complete the website (the owner's example: "if it needs data, suggest Neon because it is cheap, or Supabase for quality"). After the user connects a suggested service, the generated website must be able to use it, and later the model itself can use connected MCP servers as tools. The local model will be **replaced later** by a stronger one, so nothing may be tied to the current 7B model (qwen2.5-coder:7b on a GTX 1650, with a prompt budget of about 6 000 characters).

## Sub-project 2: connected services inside generated websites (browser-direct)

Owner decision (made): generated websites call connected services **directly from the browser**, not through a server HPT runs for each site.

Scope to design:
- Let the preview of a generated site connect to the domains of the services the user connected (today the preview CSP is `connect-src 'none'`, set in `src/server/preview/proxy-preview.ts`): a per-site allowlist derived from connected services only, never from model output.
- Give generated code the **public** configuration of a connected service as build-time variables (`VITE_*`), taken from the user's environment variables and connections; secrets must never be baked into a static bundle. The sandbox build has no network (`--network none`), so values are injected at build time only.
- In-chat suggestions: the model (or a deterministic ranker plus the model) proposes services/MCP servers from the request, using the catalog (1 348 integrations, 21 Marketplace, 16 MCP; every entry has a normalized `serviceKey`, so the same service listed in several sections can be linked). The catalog cannot fit in the prompt: shortlist a few candidates on the server by keywords first, then let the model choose and explain. Suggestions appear as cards in the chat with a Connect action.
- Questions to settle when brainstorming: which services work browser-direct (Supabase works with its public key plus row-level security; Neon needs an HTTP data API or a server because its connection string is secret: verify what Neon offers before promising it), how a site gets a key it is allowed to expose, what happens when a service cannot be used from a browser (explain it in the chat and suggest an alternative), and how the prompt budget is shared with suggestions.

## Sub-project 3: model tool use through MCP

Scope to design:
- An MCP client in the backend that connects to the user's connected/custom MCP servers (the stored URL and encrypted credential from sub-project 1), lists tools and calls them for the model.
- A tool-calling loop in the generation flow, behind a **capability flag** (for example `MODEL_TOOLS=1`): models without reliable tool calling (the current 7B) keep the existing text protocol and only get suggestions; stronger models can use tools (for example creating a database project and tables through a connected Neon or Supabase MCP server, then wiring the website to it).
- Safety: tool calls run with the user's credentials, so show what the model is about to do and ask for confirmation for state-changing calls; limit tool results injected into the prompt; time-outs and cancellation (the existing Stop button must cancel tool calls too).
- Questions to settle: transport (streamable HTTP versus SSE), credential injection per server, which servers are allowed, how results are persisted in the chat, and how the OpenAI-compatible endpoint's `tools` field is used with Ollama and with a future model.

## What sub-project 1 already provides (dependencies)

- Catalog snapshot and logos (`src/data/plugins`, `public/plugin-logos`), loader and API (`src/server/plugins/catalog.ts`, `/api/plugins/catalog`).
- Encrypted secrets (`src/server/plugins/secrets.ts`); per-user tables for connections, environment variables and skills (Task 5 onwards); the Plugins page.
- Skills are added to the prompt under their own small budget (Task 9).

## Obligations carried over from sub-project 1 (final review, 2026-12-07)

For sub-project 2 (browser-direct services):

- Environment variable values have an `unreadable` state (`status: "set" | "unreadable"` in the env API; a value encrypted under an older `AUTH_SECRET` no longer decrypts). Every consumer must handle it (skip the value and tell the user to replace it), never crash or inject garbage. Connections have the same state (`status: "connected" | "unreadable"`).
- `serviceKeyOf` (lower-case, keep `[a-z0-9]` only) degrades for non-Latin names (a name with no Latin letters or digits gives an empty or colliding key); do not rely on it alone to match services across sections.
- Skills, connections and environment variables are per user (every query is scoped by the signed-in user id): a generated site belongs to a chat, so resolve the chat owner and use only that user's rows.

For sub-project 3 (model tool use through MCP):

- Any fetch of a stored MCP URL or `baseUrl` must resolve DNS and re-check the resolved address against a complete private-range list, and refuse redirects to private hosts. The check done at save time is syntactic only.
- `isPrivateHost` (and `httpsUrlProblem`) lives in `src/lib/plugins/rules.ts`, shared by the server and the client; extend it there, never fork a copy.

## How to start

After sub-project 1 has a working `/plugins` page (Task 12 or later), open a session in the project folder and ask Claude to run the brainstorming skill for sub-project 2 using this file, then write its design, builder-check it, get it approved, and plan it; do sub-project 3 afterwards. Do not implement either before its design is approved.
