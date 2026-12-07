# HPT: local model + own sandbox (replace v0 Platform API)

Date: 2026-12-06
Status: awaiting owner approval

## Intent and why

HPT is a fork of v0.diy. Every part that matters (generating code, storing
chats/messages/files, the live preview, deploy) is delegated to the v0 Platform
API with a per-user v0 API key. Our own Postgres only stores `users` and
`chat_ownerships`.

The owner wants HPT to stop depending on v0 and instead generate websites with
a **model running locally on their own machine**, and to **run the generated
site in a sandbox that HPT itself builds**. Reasons stated: independence from
v0 (cost / key / control). The owner did not give more detail than that.

## Goals

1. A signed-in user types a prompt; a local model writes a React website;
   the files are saved; the site runs in a sandbox and appears in the existing
   preview iframe. No v0 account or key needed.
2. Follow-up prompts edit the same project (multi-turn), the preview updates.
3. The existing UI (chat panel, code panel, preview panel, chat list) keeps
   working with minimal visual change.
4. The model endpoint is configurable (base URL + model name) so a stronger
   model or a remote GPU server can be swapped in later with no code change.

## Non-goals (first version)

- Import from zip / GitHub repo, deploy to Vercel, duplicate chat, restore an
  earlier version, Vercel Connect / integrations, legacy v1 chat migration,
  credits display. These UI entries are hidden or disabled, not reimplemented.
- Matching v0 quality. A 3B-7B local model will be clearly weaker.
- Multi-tenant production hardening of the sandbox (see Constraints).
- Image attachments to the model (small local text models cannot use them).

## Anti-goals (failure even if it "works")

- Any remaining runtime call to the v0 API or requirement for a v0 key.
- Generated code able to reach the host filesystem, the HPT database, or the
  user's other services.
- A chat where the model reply stalls the whole server (generation must stream
  and be cancellable).

## Constraints

- Owner's machine: Windows 11, 15.8 GB RAM, GTX 1650 4 GB VRAM, i7-10750H.
  Docker Desktop is installed. Ollama is not installed yet.
  Realistic model: Qwen2.5-Coder 7B Q4 (partial GPU offload, roughly 5-8
  tokens/s). A landing page can take minutes. UI must show progress.
- Next.js 16 app, Postgres 17 (Docker, port 5433), pnpm 10.34.9, biome, strict
  TypeScript. `pnpm check` and `tsc --noEmit` must stay clean; CI runs them.
- The frontend is typed against `@v0-sdk/react` (`Chat`, `Message`, `Files`,
  `V0UIMessage`, ...) and talks to `/api/chats/*` routes whose paths and JSON
  shapes are listed in `src/features/chat/lib/chat-api.ts`.
- Sandbox runs generated code, so it must be isolated by Docker limits
  (CPU, memory, no host mounts, restricted network, idle timeout).

## Approaches considered

### Model runtime
- **A. OpenAI-compatible HTTP API (Ollama, LM Studio, llama.cpp, vLLM).**
  HPT calls `{MODEL_BASE_URL}/chat/completions` with streaming.
  Swap model/server by config. **Chosen by the owner.**
- B. Embed llama.cpp in the app. More work (model download, memory, GPU
  compatibility), no extra benefit. Rejected.

### How the model returns files
- **Plain text protocol (chosen, builder's call proposed to and accepted by
  the owner):** model answers with fenced blocks, each starting with a path
  line (for example `// file: src/App.tsx`). HPT parses the stream, writes
  files, streams text to the UI. More reliable with small models than
  tool-calling.
- Tool/function calling. Small local models call tools unreliably. Rejected
  for v1.

### Sandbox
- **Docker container per active chat running a Vite + React dev server
  (chosen by the owner).** HPT mounts nothing from the host; files are written
  into the container (volume or copy), the container's port is reverse-proxied
  through HPT to the preview iframe, hot reload on file changes.
- In-browser sandbox (Sandpack). Cheaper, no server cost, but the owner chose a
  real server sandbox. Kept as a possible fallback, not built.

### How to replace v0 in the code
- **Chosen: keep the frontend and the `/api/chats/*` contracts; implement a
  local backend behind them.** Add `src/server/hpt/` (chat store, generator,
  sandbox manager) exposing the subset of operations the routes use today
  (`create`, `get`, `list`, `sendMessage/stream`, `getFiles`, `updateFiles`,
  `getPreview`, `delete`, `update`, `stop`). Routes switch from the v0 client
  to this module. Message and file JSON are shaped like the v0 types the UI
  already consumes, so components change little.
- Rewrite the frontend against new types. Much larger change. Rejected.

## Design (high level)

- **DB (Drizzle migrations):** new tables `hpt_chats` (id, user_id, title,
  created/updated), `hpt_messages` (id, chat_id, role, content, status,
  created), `hpt_files` (chat_id, path, content, updated; current version
  only). `chat_ownerships` stays or is folded in.
- **Model client:** `src/server/hpt/model.ts`, streaming client for an
  OpenAI-compatible endpoint. Env: `MODEL_BASE_URL` (default
  `http://localhost:11434/v1`), `MODEL_NAME` (default `qwen2.5-coder:7b`),
  optional `MODEL_API_KEY`.
- **Prompting:** a system prompt instructs the file-block protocol and the
  fixed stack (React + TypeScript + Tailwind via CDN or preconfigured Vite
  template). Edit turns send the current files plus the user's request.
- **Parser:** incremental parser from the token stream into `{path, content}`
  files plus prose; tolerant of unclosed blocks (flush on end).
- **Sandbox manager:** one container per chat from a prebuilt template image
  (Vite + React deps preinstalled so start is seconds, not minutes), resource
  limited, no network egress beyond what is required, idle timeout, reaped on
  server start. Preview route reverse-proxies to the container port; keeps the
  existing preview-origin/token scheme for isolation from the app origin.
- **Streaming to the UI:** server emits the same update shape the UI's chat
  hooks already consume (or a thin adapter), including partial text and
  "files changed" events, plus cancel (existing stop route).
- **Cleanup:** remove the v0 key modal, key route, credits route and
  `V0_API_KEY`/`V0_API_URL` config; remove `v0` and `@v0-sdk/react` runtime
  dependence where feasible (types may be re-declared locally).

## Decided by the owner

- Model runs locally; protocol is OpenAI-compatible (approach A).
- Default model Qwen2.5-Coder 7B via Ollama (HPT may install Ollama and pull
  the model).
- Server-side Docker sandbox.
- First-version scope as in Goals / Non-goals.

## Findings and author's calls (after builder review)

Marked "call" = decided by the author, not by the owner; the owner can overturn.

- **Stream format (finding).** The client uses `V0Transport` + `useChat` from
  `@v0-sdk/react`, pointed at HPT's own `/api/chats`, `/messages`, `/resume`
  routes. The SDK's client code (`v0StreamToUIMessageStream`,
  `toV0UIMessages`, `getPendingV0Task`) parses the v0 stream and message
  format. **Call:** keep `@v0-sdk/react` as a client-side library and make the
  new server emit the same stream update format. The first plan task is to read
  that SDK source and pin the exact chunk/message shape, and to prove it with a
  fake-model stream before building anything else. If the shape proves
  impractical, the fallback is replacing `V0Transport` with the AI SDK's
  standard transport and adapting `message-parts.tsx`; decide at that point.
- **Disabled features (call).** `restore`, `duplicate`, `deploy`, `migrate`,
  `connect-status`, `project`, `download`, and the three import routes return
  `501` with a clear message; the corresponding UI entries are hidden.
- **Preview transport (call).** The Next app runs on the Windows host. HPT
  drives Docker through the `docker` CLI (or dockerode; builder's choice). Each
  container's port is published to `127.0.0.1` only. The existing
  `/preview/<token>` route reverse-proxies plain HTTP to it, keeping the
  separate preview origin and token scheme. No WebSocket proxying: Vite HMR is
  off and the UI reloads the iframe when the server reports "files changed".
  Generated apps must work under a path prefix (relative `base`).
- **Sandbox network (call).** Container has no outbound network. The template
  image preinstalls React, TypeScript, Tailwind (preconfigured, no CDN) and a
  small fixed set of common libraries. Runtime `npm install` is not supported;
  the system prompt tells the model to use only those packages.
- **Capacity (call).** At most 2 concurrent containers (least recently used is
  stopped), 512 MB RAM and 1 CPU each, idle timeout 10 minutes. A stopped
  chat's sandbox is rebuilt from `hpt_files` on next preview.
- **Ollama (call).** HPT ships a health check and setup instructions. Installing
  Ollama and pulling the ~4.7 GB model happens during implementation only after
  asking the owner for explicit consent at that moment. Base URL default
  `http://localhost:11434/v1` is correct because the app runs on the host.
- **Manual edits and history (call).** Editing code in the code panel writes
  `hpt_files` and the sandbox and creates no message. There is no version
  history in v1.
- **Existing data (call).** Old v0-backed chats are hidden from the list, not
  deleted. The stored v0 key column is left in place (no destructive
  migration); the key UI and routes are removed.
- **Acceptance (call).** CI (`pnpm check`, `tsc`, unit tests) covers the
  parser and the model client against a fake streaming server. An end-to-end
  smoke test (fake model server + real Docker container) runs locally, not in
  CI. A final manual run with real Ollama on the owner's machine is part of
  done.

## Left to the builder

- Exact Docker template contents, port allocation, reverse proxy details.
- Exact DB column types and message JSON shape, as long as the existing UI
  keeps working.
- Prompt wording and how many previous turns to include given small context
  windows (7B models: keep prompts short, send only relevant files).
- How to adapt or re-declare the `@v0-sdk/react` types.
- Test strategy, with at least: parser unit tests, model client against a
  fake streaming server, and one end-to-end smoke test.

## Risks

- Model speed/quality on this hardware may feel poor; mitigations are a smaller
  default (Qwen2.5-Coder 3B) as a switch, and visible streaming progress.
- Generated code is untrusted; Docker limits are the main control.
- Frontend coupling to v0 types may force more UI changes than expected.
