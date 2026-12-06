# Local Model + Own Sandbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace every runtime dependency on the v0 Platform API with a local OpenAI-compatible model (default Ollama + `qwen2.5-coder:7b`) and a Docker-based sandbox that builds the generated React site.

**Architecture:** The frontend and the `/api/chats/*` route contracts stay. A new `src/server/hpt/` layer (store, model client, prompt, file-block parser, generation orchestrator, sandbox builder, build queue) sits behind the routes and emits the same SSE stream format the `@v0-sdk/react` client already parses (`V0Transport`). Preview is served by HPT from the last good static build produced inside a network-less Docker container.

**Tech Stack:** Next.js 16, TypeScript, Drizzle + Postgres 17, `@v0-sdk/react` (client only), `jsondiffpatch@0.7.6`, Vitest (added), Docker CLI, Ollama.

**Spec:** `docs/superpowers/specs/2026-12-06-local-model-sandbox-design.md`

## Deviation from the spec (needs owner sign-off in review)

The spec says: container per chat running a Vite dev server, port published to `127.0.0.1`, **and** no outbound network. These conflict: Docker cannot publish ports from a `--network none` container. Resolution used here: the container is an **ephemeral build job** (`vite build`, `--network none`), the static output is copied out, and **HPT serves the static files itself** through the existing `/preview/<token>` route. Consequences: no idle containers (capacity limit becomes "one build at a time, 512 MB, 1 CPU, 60 s timeout"), no WebSocket/HMR (already out of scope), generated code only ever runs in the user's browser on the separate preview origin. Everything else in the spec is unchanged.

## Global Constraints

- Run all pnpm commands as `npx -y pnpm@10.34.9 <cmd>` (global pnpm 12 rejects the lockfile). Read `AGENTS.md` and the Next.js 16 docs in `node_modules/next/dist/docs/` before touching route handlers.
- `pnpm check` (biome) and `tsc --noEmit` must stay clean at every commit; CI runs both. Git hook runs typecheck on push.
- Line endings LF (`.gitattributes`). Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Model config env vars: `MODEL_BASE_URL` (default `http://localhost:11434/v1`), `MODEL_NAME` (default `qwen2.5-coder:7b`), optional `MODEL_API_KEY`.
- Dev DB: Postgres 17 in Docker container `hpt-postgres`, host port **5433**, db `hpt`, user `hpt`; `.env.local` holds `POSTGRES_URL`. Test DB is a separate database `hpt_test` on the same server.
- Sandbox: image `hpt-sandbox:1`; flags `--network none --memory 512m --cpus 1 --pids-limit 256 --cap-drop ALL --security-opt no-new-privileges`; build timeout 60 s; one build at a time globally; no host bind mounts (files in/out via `docker cp`).
- Allowed generated-code packages (single source `SANDBOX_PACKAGES` in `src/server/hpt/limits.ts`): `react`, `react-dom`, `lucide-react`, `clsx`; styling via preconfigured Tailwind. No runtime `npm install`.
- Limits (`src/server/hpt/limits.ts`): `MAX_FILES = 40`, `MAX_FILE_BYTES = 200_000`, `MAX_PATH_LENGTH = 200`, `MAX_CONTEXT_CHARS = 24_000`.
- Disabled features return HTTP `501` and are hidden in the UI: restore, duplicate, deploy, migrate, connect-status, project, download, resolve, import (zip/repo/files).
- Old v0-backed chats are hidden, never deleted; `users.v0_api_key_*` columns stay (no destructive migration).
- Build output and runtime data live in `.hpt-data/` (add to `.gitignore`).
- No remaining runtime call to `api.v0.dev` / `v0.app` APIs and no `V0_API_KEY` requirement when done (links to v0.app docs removed too).

## Review Focus

Most likely first. Each has a pinning test in the named task.

1. Model replies with prose only (no file blocks): message saved, files and preview unchanged, no crash. (Task 6)
2. Model stream ends mid-file (unclosed fence, dropped connection, user presses stop): partial file is never saved over a good one; closed files before it are kept; message status is `error` or `stopped`. (Tasks 3, 6)
3. Ollama not running or model not pulled: create/send fails fast with a readable 503, no orphan empty chat is left behind. (Tasks 4, 10)
4. Hostile or oversized file paths from the model (`../x`, absolute, `node_modules/...`, `.git/...`, 500-char names, 41 files): rejected, not written, not tarred into the container, not served. (Tasks 3, 7, 8)
5. Generated code fails to build after an earlier successful build: preview keeps serving the previous good build; with no good build it shows an escaped build log, never a blank page. (Task 8)

---

### Task 1: Test harness and SSE stream contract

**Files:**
- Create: `vitest.config.ts`, `src/server/hpt/stream-encoder.ts`, `src/server/hpt/__tests__/stream-encoder.test.ts`, `src/test/server-only-stub.ts`
- Modify: `package.json` (add devDependency `vitest`, dependency `jsondiffpatch@0.7.6`, scripts `"test": "vitest run"`), `.gitignore` (`.hpt-data/`)

**Interfaces:**
- Produces:
  - `type HptStreamEvent = V0StreamEvent` (re-export of the `v0` type; events: `chat`, `chat.title`, `message` snapshot if the union has one, `message.parts.chunk`, `message.usage`, `error`).
  - `partsDelta(prev: Message["parts"], next: Message["parts"]): unknown` (jsondiffpatch delta).
  - `encodeEventStream(events: AsyncIterable<HptStreamEvent>, signal?: AbortSignal): Response` (`text/event-stream`, each event `data: <JSON>\n\n`).

- [ ] **Step 1: Configure Vitest** with alias `@` → `src` and alias `server-only` → `src/test/server-only-stub.ts` (empty module); env `NODE_ENV=test`. `pnpm test` runs with zero tests passing trivially.
- [ ] **Step 2: Spike.** Read the union members of `ChatStreamEvent` / `MessageStreamEvent` in `node_modules/v0/dist/payload-*.d.mts` and how `readV0Stream` (in `node_modules/v0/dist/stream-*.mjs`, minified) reduces events into `V0StreamUpdate` (`chat`, `message`, `parts`, `usage`, `title`, final `done`). Write the findings as a comment block at the top of `stream-encoder.ts` (event order the client needs, what marks the end).
- [ ] **Step 3: Write failing tests** in `stream-encoder.test.ts`:
  - `round-trips chat, title, parts and usage through readV0Stream`: encode events for one chat + one assistant message (text part then file-edit part via two `partsDelta` chunks), pass the `Response` to `readV0Stream`, assert `await result.final` has `status === "done"`, `chat.id`, `title`, and `parts` deep-equal to the final parts array.
  - `error event rejects final with V0StreamError` (`code` preserved).
  - `aborting the signal closes the response body without throwing`.
- [ ] **Step 4: Run** `npx -y pnpm@10.34.9 test` → FAIL (module missing).
- [ ] **Step 5: Implement** `partsDelta` and `encodeEventStream` per the spike notes; use a `ReadableStream` that pulls from the async iterable.
- [ ] **Step 6: Run tests** → PASS. If the SDK reducer needs an event the spike missed, fix the encoder, not the test.
- [ ] **Step 7: Commit** `feat(hpt): vitest harness and v0-compatible SSE encoder`.

### Task 2: Database schema and store

**Files:**
- Modify: `src/server/db/schema.ts`
- Create: `src/server/db/migrations/*` (via `pnpm db:generate`), `src/server/db/queries/hpt-store.ts`, `src/server/hpt/__tests__/hpt-store.test.ts`, `src/test/db.ts`
- Modify: `vitest.config.ts` (test env: `POSTGRES_URL` for `hpt_test`)

**Interfaces:**
- Produces tables: `hpt_chats(id uuid pk, user_id uuid fk users, title varchar(255) null, created_at, updated_at)`, `hpt_messages(id uuid pk, chat_id uuid fk cascade, role varchar(16), content text, parts jsonb, status varchar(16) in 'streaming'|'done'|'error'|'stopped', created_at, updated_at)`, `hpt_files(chat_id uuid fk cascade, path text, content text, updated_at, pk(chat_id, path))`.
- Produces in `hpt-store.ts` (all async; rows mapped to the `Chat`/`Message`/`Files` types from `"v0"` so UI types stay unchanged):
  - `createChat(userId: string, title?: string): Promise<Chat>`; `getChat(chatId): Promise<ChatRow | null>` (includes `user_id`); `listChatsByUser(userId): Promise<Chat[]>` (newest `updated_at` first); `renameChat(chatId, title)`; `deleteChat(chatId)`; `countChatsCreatedSince(userId, since: Date): Promise<number>`.
  - `insertMessage(input: {chatId; role; content; parts; status}): Promise<Message>`; `updateMessage(id, patch: {content?; parts?; status?})`; `listMessages(chatId, {limit; cursor?}): Promise<{messages: Message[]; cursor: string | null}>` (same ordering and cursor semantics as `MessageListResponse`; verify against how `use-chat-session.ts` and `toV0UIMessages` consume it).
  - `listFiles(chatId): Promise<Files>` (`encoding: "utf8"`); `upsertFiles(chatId, files: {path; content}[])`; `replaceFiles(chatId, files)` (upsert given, delete the rest).

- [ ] **Step 1:** Create test DB: `docker exec hpt-postgres psql -U hpt -c "CREATE DATABASE hpt_test"`; `src/test/db.ts` exports `resetDb()` which migrates then truncates the three `hpt_*` tables and `users`.
- [ ] **Step 2: Write failing tests:** `listChatsByUser returns only that user's chats newest first`; `deleteChat cascades messages and files`; `listMessages pages with cursor and returns null cursor at the end`; `replaceFiles removes files not in the new set`; `countChatsCreatedSince counts only chats after the cutoff`.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Add tables, `pnpm db:generate`, apply, implement store. **Step 5:** Run → PASS.
- [ ] **Step 6: Commit** `feat(hpt): chat, message and file store`.

### Task 3: File-block parser and path sanitizer

**Files:**
- Create: `src/server/hpt/limits.ts`, `src/server/hpt/file-block-parser.ts`, `src/server/hpt/__tests__/file-block-parser.test.ts`

**Interfaces:**
- Produces: `limits.ts` constants from Global Constraints; `sanitizeFilePath(raw: string): string | null` (normalizes `\`→`/`, strips leading `./`; returns `null` for empty, absolute, containing `..`, starting `node_modules/` or `.git/`, longer than `MAX_PATH_LENGTH`).
- Produces: `type ParserEvent = {type:"text"; text:string} | {type:"file-start"; path:string} | {type:"file-chunk"; path:string; text:string} | {type:"file-end"; path:string; content:string} | {type:"file-abort"; path:string; reason:"unclosed"|"invalid-path"|"too-large"|"too-many-files"}`; `createFileBlockParser(): {push(chunk: string): ParserEvent[]; end(): ParserEvent[]}`.
- Protocol: a file block is a fenced block whose first content line is `// file: <path>`; that line is not part of the content. Text outside blocks is `text`.

- [ ] **Step 1: Write failing tests:** `parses one file block between prose`; `handles the opening fence split across chunks ("``" then "`tsx\n// file: src/App.tsx")`; `parses two files in one reply`; `end() with an unclosed block emits file-abort reason unclosed and no file-end`; `rejects ../x, /etc/passwd, node_modules/a.js, .git/config and a 201-char path with file-abort invalid-path`; `41st file emits file-abort too-many-files`; `a file over MAX_FILE_BYTES emits file-abort too-large`; `a fenced block without a "// file:" line is treated as text`; `sanitizeFilePath("src\\a.tsx") === "src/a.tsx"`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement as a small state machine; content is only emitted as `file-end` when the closing fence arrives. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(hpt): incremental file-block parser`.

### Task 4: Model client

**Files:**
- Create: `src/server/hpt/model.ts`, `src/server/hpt/__tests__/model.test.ts`, `src/test/fake-model-server.ts`
- Modify: `src/lib/api-error-codes.ts` (add `modelUnavailable`), `.env.example`

**Interfaces:**
- Produces: `interface ModelConfig {baseUrl: string; model: string; apiKey?: string}`; `getModelConfig(env?: NodeJS.ProcessEnv): ModelConfig`; `type ChatTurn = {role: "system"|"user"|"assistant"; content: string}`; `streamModel(turns: ChatTurn[], opts?: {signal?: AbortSignal; config?: ModelConfig}): AsyncIterable<string>` (yields content deltas); `checkModel(config?): Promise<{ok:true} | {ok:false; reason:"unreachable"|"model-missing"; message:string}>`.
- Produces test helper: `startFakeModelServer(script: string[] | {status:number; body:string}): Promise<{baseUrl: string; close(): Promise<void>}>` speaking OpenAI-style SSE (`data: {"choices":[{"delta":{"content":"..."}}]}` … `data: [DONE]`), plus `GET /models` listing `qwen2.5-coder:7b`.
- Errors: unreachable or non-2xx → `HttpError(503, <readable message>, API_ERROR_CODES.modelUnavailable)`.

- [ ] **Step 1: Write failing tests:** `getModelConfig uses defaults http://localhost:11434/v1 and qwen2.5-coder:7b`; `streamModel yields deltas in order`; `aborting the signal stops iteration and closes the connection`; `streamModel to a closed port throws HttpError 503 with modelUnavailable`; `checkModel reports model-missing when /models lacks the model`; `checkModel reports unreachable on connection refused`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement with `fetch` + manual SSE line parsing. **Step 4:** Run → PASS.
- [ ] **Step 5:** Document the three env vars in `.env.example`. **Step 6: Commit** `feat(hpt): OpenAI-compatible streaming model client`.

### Task 5: Prompt builder

**Files:**
- Create: `src/server/hpt/prompt.ts`, `src/server/hpt/__tests__/prompt.test.ts`

**Interfaces:**
- Consumes: `ChatTurn` (Task 4), `SANDBOX_PACKAGES`, `MAX_CONTEXT_CHARS` (Task 3).
- Produces: `SYSTEM_PROMPT: string`; `buildTurns(input: {history: {role:"user"|"assistant"; content:string}[]; files: {path:string; content:string}[]; userMessage: string}): ChatTurn[]`.

- [ ] **Step 1: Write failing tests:** `system prompt teaches the "// file:" block protocol and lists SANDBOX_PACKAGES`; `no files → system + user turns only`; `existing files appear in a context turn as path plus content`; `when files exceed MAX_CONTEXT_CHARS the largest files are omitted from content but all paths are still listed`; `history keeps only the last 6 messages`; `total character count never exceeds MAX_CONTEXT_CHARS plus system prompt length`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. System prompt wording is the implementer's call but must instruct: React + TypeScript, entry file `src/App.tsx` default-exporting `App`, Tailwind classes only, allowed packages only, always output **complete files** in blocks, brief prose. **Step 4:** Run → PASS. **Step 5: Commit** `feat(hpt): prompt builder with context budget`.

### Task 6: Generation orchestrator

**Files:**
- Create: `src/server/hpt/generate.ts`, `src/server/hpt/generation-registry.ts`, `src/server/hpt/__tests__/generate.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5 (`HptStreamEvent`, `partsDelta`, store functions, `createFileBlockParser`, `streamModel`, `buildTurns`).
- Produces: `generateReply(input: {chatId: string; message: string; signal?: AbortSignal; newChat?: boolean}, deps?: {streamModel?: typeof streamModel; onFilesChanged?: (chatId: string) => void}): AsyncGenerator<HptStreamEvent>`; `acquireGeneration(chatId: string): {release(): void; abort(): void}` (throws `HttpError(409, "A reply is already being generated for this chat")`); `stopGeneration(chatId: string, messageId: string): boolean`.
- Behavior: first event is the `chat` snapshot; inserts user message then assistant message (`status: "streaming"`); assistant `parts` = one growing `text` part for prose plus one `file-edit` part per file (`operation` `create` or `update` depending on whether the path existed; `finishedAt` set on file-end); each closed file is saved with `upsertFiles` immediately and `onFilesChanged(chatId)` called after the last one; for a new chat, title = first 60 chars of the message (`chat.title` event + `renameChat`); ends with status `done`.

- [ ] **Step 1: Write failing tests** (fake `streamModel` via `deps`, real test DB):
  - `creates files from file blocks and finishes done`
  - `prose-only reply saves the text, leaves files unchanged, status done` (Review Focus 1)
  - `stream that ends inside an unclosed block discards that file, keeps earlier closed files, status error, emits error event with code model_truncated` (Review Focus 2)
  - `aborting mid-stream sets status stopped and keeps already-closed files` (Review Focus 2)
  - `a second concurrent generation on the same chat throws 409`
  - `hostile paths are skipped and never written to hpt_files` (Review Focus 4)
  - `onFilesChanged is called once when at least one file was saved, never when none were`
  - `existing path is reported as file-edit operation update`
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5: Commit** `feat(hpt): generation orchestrator`.

### Task 7: Sandbox image and builder

**Files:**
- Create: `docker/sandbox/Dockerfile`, `docker/sandbox/package.json`, `docker/sandbox/vite.config.ts` (relative `base: "./"`), `docker/sandbox/index.html`, `docker/sandbox/src/main.tsx`, `src/server/hpt/sandbox.ts`, `src/server/hpt/__tests__/sandbox.test.ts`
- Modify: `package.json` (script `"sandbox:image": "docker build -t hpt-sandbox:1 docker/sandbox"`)

**Interfaces:**
- Produces: `type BuildResult = {ok: true; outDir: string} | {ok: false; log: string}`; `buildProject(chatId: string, files: {path: string; content: string}[], deps?: {run?: DockerRunner; timeoutMs?: number}): Promise<BuildResult>` where `type DockerRunner = (args: string[], opts?: {input?: Buffer; signal?: AbortSignal}) => Promise<{code: number; stdout: Buffer; stderr: Buffer}>` (default spawns the `docker` CLI without a shell). `outDir` is `.hpt-data/builds/<chatId>/<buildId>/`.
- Flow: `docker create` with the Global Constraints flags → `docker cp` a tar of the files into `/app/src` (each path re-validated with `sanitizeFilePath`; invalid paths abort the build) → `docker start -a` → on success `docker cp` `/app/dist` out → always `docker rm -f`. Image's default command runs `vite build` (template entry imports `./App`, so a project without `src/App.tsx` fails with a readable log).

- [ ] **Step 1: Write failing unit tests with a fake `DockerRunner`:** `creates the container with --network none, --memory 512m, --cpus 1, --pids-limit 256, --cap-drop ALL and no -v bind mounts`; `always removes the container, also on failure and timeout`; `timeout kills the build and returns ok:false with a timeout message`; `non-zero exit returns ok:false with the build log`; `a file path containing ".." aborts before docker create is called` (Review Focus 4); `template package.json dependencies include every SANDBOX_PACKAGES entry`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `sandbox.ts` and the template (React 19, TypeScript, Vite, Tailwind preconfigured, `lucide-react`, `clsx`, all installed at image build). **Step 4:** Run unit tests → PASS.
- [ ] **Step 5: Integration test** (`describe.skipIf(!process.env.HPT_E2E)`): `npx -y pnpm@10.34.9 sandbox:image`, then `buildProject` with a hello-world `src/App.tsx` returns `ok:true` and `outDir/index.html` exists; a file with a syntax error returns `ok:false` and the log mentions the file. Run with `HPT_E2E=1`.
- [ ] **Step 6: Commit** `feat(hpt): network-less docker sandbox builder`.

### Task 8: Build queue and static preview serving

**Files:**
- Create: `src/server/hpt/build-queue.ts`, `src/server/hpt/__tests__/build-queue.test.ts`, `src/server/preview/__tests__/serve-build.test.ts`
- Modify: `src/server/preview/proxy-preview.ts` (replace v0 upstream fetching with static serving; keep `proxyPreviewRequest(request, token, path)` signature, token verification, `securityHeaders`, loading page), `src/server/preview/preview-url.ts` (append `?v=<version>` to `url`), `src/features/chat/components/preview-panel.tsx` (reload the iframe when the version changes)

**Interfaces:**
- Consumes: `buildProject` (Task 7), `listFiles` (Task 2).
- Produces: `requestBuild(chatId: string): void` (debounce 500 ms, one build at a time globally, one pending per chat); `getBuildState(chatId: string): {status: "idle"|"building"|"ready"|"failed"; version: number; log?: string}`; `ensureBuilt(chatId: string): Promise<void>` (builds from stored files when no good build exists, e.g. after server restart); `getServedBuildDir(chatId: string): string | null` (last good build only; older builds pruned).
- Serving rules: path → file inside the good build dir (resolve and verify it stays inside, else 404); unknown path without extension → `index.html`; correct `Content-Type`; while `building` with no good build → existing loading page; `failed` with no good build → page with HTML-escaped log; `failed` with a good build → keep serving the good build.

- [ ] **Step 1: Write failing tests:** queue — `coalesces rapid requestBuild calls into one build`; `runs at most one build globally even for two chats`; `a failed build keeps the previous good version served` (Review Focus 5); `version increases only on successful builds`. Serving — `serves index.html for "/" and for unknown extensionless routes`; `serves assets with correct content type`; `path "..%2f..%2fetc/passwd" returns 404` (Review Focus 4); `token for another user's chat returns 403`; `failed first build renders an escaped log, not blank` (Review Focus 5).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Remove v0 imports, trusted-hosts logic and `LOADING_SEGMENT` naming that references v0 only if unused after the rewrite. **Step 4:** Run → PASS.
- [ ] **Step 5:** In `preview-panel.tsx` make the iframe `src` include the version and refetch `/preview-url` after an assistant message finishes or files are saved (read the component first; use its existing SWR/mutate pattern). Verify with a unit test only if the project already tests components; otherwise verify in Task 13's manual run.
- [ ] **Step 6: Commit** `feat(hpt): build queue and static preview serving`.

### Task 9: Chat CRUD routes and authorization

**Files:**
- Modify: `src/server/chats/route-auth.ts` (`AuthorizedChatRoute = {userId; chatId}`; drop `v0`), `src/server/chats/ownership.ts` (`assertChatOwner` via `getChat`: 404 missing, 403 other user; remove the v1/legacy branch), `src/server/chats/get-user-chat.ts`, `src/server/chats/list-user-chats.ts`, `src/server/chats/rate-limit.ts` (use `countChatsCreatedSince` from the hpt store), `src/app/api/chats/route.ts` (GET only here), `src/app/api/chats/[chatId]/route.ts` (GET/PATCH/DELETE), `src/app/api/chats/[chatId]/messages/route.ts` (GET only here), `src/app/api/chats/[chatId]/files/route.ts`
- Modify (temporary 501 stubs so `tsc` stays green between commits; ruling in the ledger): POST handlers of `src/app/api/chats/route.ts` and `src/app/api/chats/[chatId]/messages/route.ts`, plus the stop, resume, resolve, restore, duplicate, deploy, migrate, connect-status, project, download routes and `src/app/api/chats/import/{files,repo,zip}/route.ts`. Each returns `HttpError(501, "Not available in HPT yet")` through `handleRoute`; Task 10 replaces the POST/stop/resume ones; Task 11 deletes the import ones.
- Create: `src/server/chats/__tests__/chat-routes.test.ts`

**Interfaces:**
- Consumes: store (Task 2), `requestBuild` (Task 8).
- Produces: unchanged HTTP contracts from `src/features/chat/lib/chat-api.ts` for these routes. `PATCH files` writes with `replaceFiles`, calls `requestBuild`, returns the same shape the route returned before (check the existing `updateFilesBodySchema` and client `updateFiles`).

- [ ] **Step 0:** Anything that still imports `v0` helpers beyond the stubs above must be fixed here; `tsc --noEmit` and `pnpm check` must pass at this commit.
- [ ] **Step 1: Write failing tests** calling the route handlers directly with `Request` objects (mock only `requireUserId` and `assertSameOrigin` from `@/server/http/request`): `GET /api/chats lists only the caller's chats newest first`; `GET chat of another user returns 403`; `GET unknown chat returns 404`; `PATCH files stores files and calls requestBuild once`; `PATCH files with a ".." path returns 400 and stores nothing` (Review Focus 4); `DELETE removes the chat and its files`; `create-chat rate limit (50 per 24 h) returns 429`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement, keeping response JSON shapes. **Step 4:** Run → PASS; run `tsc --noEmit` and fix callers of the removed `v0` field. **Step 5: Commit** `feat(hpt): chat CRUD and files routes on local store`.

### Task 10: Streaming routes (create, send, stop, resume)

**Files:**
- Modify: `src/app/api/chats/route.ts` (POST), `src/app/api/chats/[chatId]/messages/route.ts` (POST), `src/app/api/chats/[chatId]/messages/[messageId]/stop/route.ts`, `src/app/api/chats/[chatId]/resume/route.ts`
- Create: `src/server/chats/__tests__/stream-routes.test.ts`

**Interfaces:**
- Consumes: `generateReply`, `acquireGeneration`, `stopGeneration` (Task 6), `encodeEventStream` (Task 1), `checkModel` (Task 4), `requestBuild` (Task 8).
- Behavior: POST create: auth → body schema (`createChatBodySchema`, attachments ignored) → rate limit → `checkModel()`; if not ok throw `HttpError(503, message, modelUnavailable)` **before** creating any chat (Review Focus 3) → `encodeEventStream(generateReply({newChat: true, ...}, {onFilesChanged: requestBuild}), request.signal)`. POST send: same without `newChat`. stop → `stopGeneration` then `{ok: true}`. resume: if nothing is generating return `204`; otherwise `409` (v1 does not re-attach).

- [ ] **Step 1: Write failing tests** with the fake model server (Task 4) and `MODEL_BASE_URL` pointed at it, reading the response through `readV0Stream`: `create returns a stream whose final message contains the file-edit parts and creates hpt_files rows`; `create with the model server down returns 503 and leaves no chat row` (Review Focus 3); `create with a missing model returns 503 with the "pull the model" message`; `send continues the same chat and includes existing files in the prompt` (assert what the fake server received); `two sends at once: second gets 409`; `stop aborts the generation and the message becomes stopped`; `another user cannot send to my chat (403)`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5: Commit** `feat(hpt): streaming create/send/stop/resume routes`.

### Task 11: Remove v0 server code, disable unsupported routes

**Files:**
- Delete: `src/server/v0/*`, `src/app/api/user/v0-key/route.ts`, `src/app/api/user/credits/route.ts`, `src/app/api/chats/import/*`, `src/server/chats/import-chat.ts`, `src/server/chats/legacy-chats.ts`, `src/server/db/queries/v0-api-keys.ts`, `src/server/db/queries/chat-ownerships.ts` (after callers moved)
- Modify: routes `restore`, `duplicate`, `deploy`, `migrate`, `connect-status`, `project`, `download`, `resolve` → handler returns `501` JSON `{error: "Not available in HPT yet"}` through `handleRoute` and `HttpError(501, ...)`; `src/server/env.ts` (drop v0 URL handling; keep model env). The 501 stubs for restore/duplicate/deploy/migrate/connect-status/project/download/resolve already exist from Task 9; Task 11 only keeps them and asserts them in the test, `.env.example`, `README.md`, `CONTRIBUTING.md`
- Create: `src/server/hpt/__tests__/no-v0-runtime.test.ts`

**Interfaces:**
- Produces: nothing new; removes `getV0ClientForUser`, `createUserV0Client`, `unwrapV0` and friends.

- [ ] **Step 1: Write failing test** `no-v0-runtime.test.ts`: scans `src/**/*.{ts,tsx}` and asserts (a) no occurrence of `api.v0.dev`, `V0_API_KEY`, `V0_API_URL`, (b) every `from "v0"` import is `import type` (type-only), (c) the 8 disabled routes respond 501 when called. The scan skips `__tests__` directories, `src/test/` and itself.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Delete/modify per Files; fix all compile errors until `tsc --noEmit` is clean. **Step 4:** Run full `pnpm test` and `pnpm check` → PASS.
- [ ] **Step 5: Commit** `refactor: remove v0 runtime dependency, disable unsupported routes`.

### Task 12: Remove v0 from the UI

**Files:**
- Delete: `src/features/v0-api-key/*`, legacy-chat components (`legacy-chat-notice.tsx`, `legacy-chats-section.tsx`), `src/lib/v0-models.ts` after its users are updated
- Modify: `src/components/layout/user-nav.tsx` (remove "v0 API key" item), `src/features/auth/components/auth-card.tsx` (remove "Bring your own key" and "Powered by the v0 Platform API" copy; replace with local-model messaging), `src/features/auth/**` register copy ("Start building with your own v0 API key"), `src/features/chat/components/new-chat-hero.tsx` (remove the v0 badge link), `src/features/chat/components/model-picker.tsx` (show the configured model name read-only via a small `GET /api/model` returning `{model}`; remove modelId choices), `src/features/chat/components/import-menu.tsx`, `deploy-button.tsx`, `chat-actions-menu.tsx` (hide import, deploy, duplicate, "Open in v0.app", restore), `src/features/chat/hooks/use-chat-session.ts` and `use-new-chat.ts` (drop `requireV0ApiKey` / key-modal flow), `src/features/env-setup/components/env-setup.tsx` (check POSTGRES_URL/AUTH_SECRET/model reachability instead of v0), `src/server/chats/schemas.ts` (remove `modelConfiguration`, `V0_MODEL_IDS`)
- Modify: `src/features/chat/lib/chat-errors.ts` (map `modelUnavailable` to the message "The local model isn't running. Start Ollama and pull the model.")

**Interfaces:**
- Consumes: error code `modelUnavailable` (Task 4); `GET /api/model` (create `src/app/api/model/route.ts` returning `{model: getModelConfig().model}` for signed-in users).

- [ ] **Step 1:** Update the `no-v0-runtime` test from Task 11 to also fail on the strings `v0.app`, `"v0 API key"` and `V0ApiKey` anywhere in `src/` outside `__tests__`, `src/test/` and the test file itself (README may keep a "based on v0.diy" credit). Run → FAIL.
- [ ] **Step 2:** Make the UI changes; follow `tsc` errors to completion. **Step 3:** `pnpm test`, `pnpm check`, `tsc --noEmit` → PASS.
- [ ] **Step 4: Commit** `refactor(ui): remove v0 key flow and unsupported actions`.

### Task 13: Local setup, end-to-end smoke test and manual run

**Files:**
- Create: `src/test/e2e/smoke.test.ts`, `docs/local-model-setup.md`
- Modify: `package.json` (script `"test:e2e": "HPT_E2E=1 vitest run src/test/e2e"` written Windows-safe, e.g. via `cross-env` devDependency), `README.md` (quick start for HPT: Docker Postgres, Ollama, `pnpm sandbox:image`)

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the smoke test** (skipped unless `HPT_E2E=1`): start the fake model server returning one `src/App.tsx` block; register a user in the test DB; call create-chat route handler; read the stream to `done`; wait on `ensureBuilt`; assert `getBuildState(chatId).status === "ready"` and the served `index.html` contains the app's bundle reference; then call send with a second fake reply that edits `src/App.tsx` and assert the version increased.
- [ ] **Step 2:** Run `npx -y pnpm@10.34.9 sandbox:image` then `npx -y pnpm@10.34.9 test:e2e` → PASS.
- [ ] **Step 3: Ask the owner for explicit consent** to install Ollama and download `qwen2.5-coder:7b` (~4.7 GB). Only after a clear yes: `winget install Ollama.Ollama`, `ollama pull qwen2.5-coder:7b`, confirm `http://localhost:11434/v1/models` lists it. Write `docs/local-model-setup.md` with these steps and the smaller `qwen2.5-coder:3b` switch (`MODEL_NAME`).
- [ ] **Step 4: Manual run** with `pnpm dev`: register, prompt "Tạo landing page giới thiệu công ty HPT", observe streaming text, the file list in the code panel, and the preview loading then rendering; send a follow-up edit; stop a generation midway; confirm the preview still shows the last good version. Record what happened in the docs file; fix any defect found (new commit per fix).
- [ ] **Step 5:** Final `pnpm test`, `pnpm check`, `tsc --noEmit`; confirm CI-equivalent passes. **Step 6: Commit** `docs+test: local model setup and e2e smoke`.
