import "server-only";

import type { Message } from "v0";
import {
  getChat,
  insertMessage,
  listFiles,
  listMessages,
  renameChat,
  toChat,
  updateMessage,
  upsertFiles,
} from "@/server/db/queries/hpt-store";
import { listEnabledSkillsForPrompt } from "@/server/db/queries/plugins-store";
import type { HptMessageStatus } from "@/server/db/schema";
import { HttpError } from "@/server/http/errors";
import { loadPluginGate, type PluginGate } from "@/server/plugins/tools";
import { createFileBlockParser, type ParserEvent } from "./file-block-parser";
import { acquireGeneration } from "./generation-registry";
import {
  type ChatTurn,
  getContextChars,
  getSkillsChars,
  modelCanCallTools,
  streamModel,
} from "./model";
import {
  streamWithTools,
  TOOL_RESULTS_CHARS,
  TOOL_RESULTS_WARNING,
} from "./model-gate";
import { admitFileError } from "./project-files";
import { buildTurns, MAX_HISTORY_MESSAGES } from "./prompt";
import { type HptStreamEvent, partsDelta } from "./stream-encoder";

/** At most one `message.parts.chunk` per interval, unless a file starts/ends. */
export const DELTA_INTERVAL_MS = 50;
export const TITLE_MAX_LENGTH = 60;
export const MODEL_TRUNCATED_CODE = "model_truncated";

type Parts = Message["parts"];
type TextPart = Extract<Parts[number], { type: "text" }>;
type FileEditPart = Extract<Parts[number], { type: "file-edit" }>;
type Failure = { message: string; code?: string };

export interface GenerateReplyInput {
  chatId: string;
  message: string;
  signal?: AbortSignal;
  newChat?: boolean;
}

export interface GenerateReplyDeps {
  streamModel?: typeof streamModel;
  loadPluginGate?: typeof loadPluginGate;
  /** Called once after the model stream ends if at least one file was saved. */
  onFilesChanged?: (chatId: string) => void;
}

const TRUNCATED: Failure = {
  message:
    "The model's reply ended in the middle of a file. That file was not saved; files before it were.",
  code: MODEL_TRUNCATED_CODE,
};

const noop = () => undefined;
// Parts are stored as JSON, so timestamps are ISO strings at runtime.
const now = () => new Date().toISOString() as unknown as Date;
const event = (value: Record<string, unknown>) =>
  value as unknown as HptStreamEvent;

/**
 * The assistant message being built: one growing text part (index 0, so the
 * client's per-index text streaming never shifts) followed by one file-edit
 * part per file block, appended at file-start and finished at file-end.
 */
class ReplyState {
  readonly text: TextPart = { type: "text", text: "" };
  readonly parts: Parts = [this.text];
  saved = 0;
  truncated = false;
  private emitted: Parts = [];
  private dirty = true;
  private lastEmit = 0;
  private open: FileEditPart | undefined;

  constructor(
    private readonly chatId: string,
    readonly messageId: string,
    private readonly known: Set<string>,
  ) {}

  /** Applies parser events; true when a file started, ended or was dropped. */
  async apply(events: ParserEvent[]): Promise<boolean> {
    let structural = false;
    for (const ev of events) {
      if (ev.type === "text") {
        this.addText(ev.text);
      } else if (ev.type === "file-start") {
        this.startFile(ev.path);
        structural = true;
      } else if (ev.type === "file-end") {
        await this.endFile(ev.path, ev.content);
        structural = true;
      } else if (ev.type === "file-abort") {
        structural = this.abortFile(ev.path, ev.reason) || structural;
      }
      // file-chunk: content is only ever persisted by file-end.
    }
    return structural;
  }

  /** Milliseconds until a pending change should be emitted; undefined if none. */
  dueIn(): number | undefined {
    if (!this.dirty) {
      return undefined;
    }
    return Math.max(0, this.lastEmit + DELTA_INTERVAL_MS - Date.now());
  }

  /** The delta since the last emitted snapshot, if anything changed. */
  takeDelta(): HptStreamEvent | undefined {
    if (!this.dirty) {
      return undefined;
    }
    this.dirty = false;
    this.lastEmit = Date.now();
    const delta = partsDelta(this.emitted, this.parts);
    if (delta === undefined) {
      return undefined;
    }
    this.emitted = structuredClone(this.parts);
    return event({ object: "message.parts.chunk", id: this.messageId, delta });
  }

  /** Drops a file block that never closed and marks the text finished. */
  finish(): void {
    if (this.open) {
      this.removeOpen();
    }
    this.text.text = this.text.text.trimEnd();
    this.text.finishedAt = now();
    this.dirty = true;
  }

  /** Persists content (= the prose only), parts and, if given, the status. */
  save(status?: HptMessageStatus): Promise<void> {
    return updateMessage(this.messageId, {
      content: this.text.text,
      parts: this.parts,
      ...(status && { status }),
    });
  }

  private addText(text: string): void {
    const piece = this.text.text === "" ? text.trimStart() : text;
    if (piece === "") {
      return;
    }
    this.text.startedAt ??= now();
    this.text.text += piece;
    this.dirty = true;
  }

  private startFile(path: string): void {
    this.open = {
      type: "file-edit",
      operation: this.known.has(path) ? "update" : "create",
      path,
      startedAt: now(),
    };
    this.parts.push(this.open);
    this.dirty = true;
  }

  private async endFile(path: string, content: string): Promise<void> {
    // The same rules as the sandbox build: a file it would refuse is never
    // stored (it would break every later build of the chat).
    const rejected = admitFileError({ path, content }, [...this.known]);
    if (rejected) {
      if (this.open?.path === path) {
        this.removeOpen();
      }
      this.addText(`\n\nNot saved: ${rejected}\n\n`);
      this.dirty = true;
      return;
    }
    await upsertFiles(this.chatId, [{ path, content }]);
    this.known.add(path);
    this.saved += 1;
    if (this.open?.path === path) {
      this.open.finishedAt = now();
      this.open = undefined;
    }
    this.dirty = true;
    // Persist progress so a reload mid-stream shows the files written so far.
    await this.save();
  }

  private abortFile(path: string, reason: string): boolean {
    if (reason === "unclosed") {
      this.truncated = true;
    }
    if (this.open?.path !== path) {
      return false;
    }
    this.removeOpen();
    return true;
  }

  // The open part is always the last one, so removing it shifts no index.
  private removeOpen(): void {
    const index = this.open ? this.parts.indexOf(this.open) : -1;
    if (index !== -1) {
      this.parts.splice(index, 1);
    }
    this.open = undefined;
    this.dirty = true;
  }
}

function* emitDelta(reply: ReplyState): Generator<HptStreamEvent> {
  const delta = reply.takeDelta();
  if (delta) {
    yield delta;
  }
}

const TICK = Symbol("tick");

/** Resolves with the next model chunk, or TICK once `dueMs` has passed. */
async function nextOrTick<T>(
  next: Promise<T>,
  dueMs: number | undefined,
): Promise<T | typeof TICK> {
  if (dueMs === undefined) {
    return next;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = new Promise<typeof TICK>((resolve) => {
    timer = setTimeout(() => resolve(TICK), dueMs);
  });
  try {
    return await Promise.race([next, tick]);
  } finally {
    clearTimeout(timer);
  }
}

function toFailure(error: unknown): Failure {
  if (error instanceof HttpError) {
    return error.code
      ? { message: error.message, code: error.code }
      : { message: error.message };
  }
  console.error("generateReply failed:", error);
  return { message: "The reply could not be generated." };
}

function nextChunk(
  iterator: AsyncIterator<string>,
): Promise<IteratorResult<string>> {
  const next = iterator.next();
  // Handled where it is awaited; this only avoids an unhandled rejection
  // when the consumer stops while the request is in flight.
  next.catch(noop);
  return next;
}

/** Parses one model chunk and emits a delta when one is due. */
async function* applyChunk(
  reply: ReplyState,
  parser: ReturnType<typeof createFileBlockParser>,
  chunk: string,
): AsyncGenerator<HptStreamEvent> {
  const structural = await reply.apply(parser.push(chunk));
  if (structural || reply.dueIn() === 0) {
    yield* emitDelta(reply);
  }
}

/** How the model stream ended: by itself, by a save failing, or not at all. */
type SourceEnd = "model" | "save" | undefined;

/** Makes sure the model request is closed once `streamInto` is left. */
async function closeSource(
  iterator: AsyncIterator<string>,
  ended: SourceEnd,
  controller: { abort(): void },
): Promise<void> {
  if (ended === "model") {
    return;
  }
  if (ended === undefined) {
    // Stopped early (consumer returned): abort first, or a model stuck in
    // next() would make return() wait forever.
    controller.abort();
  }
  // "save": the model generator is suspended at a yield with its request
  // open. return() closes it without aborting the handle, which would turn
  // this error into "stopped".
  await iterator.return?.().catch(noop);
}

/**
 * Feeds model chunks through the parser into `reply`, yielding throttled
 * deltas. Returns the failure, if the model (or saving) failed. A stalled
 * model still gets pending text flushed by a timer.
 */
async function* streamInto(
  reply: ReplyState,
  parser: ReturnType<typeof createFileBlockParser>,
  source: AsyncIterable<string>,
  controller: { signal: AbortSignal; abort(): void },
): AsyncGenerator<HptStreamEvent, Failure | undefined> {
  const iterator = source[Symbol.asyncIterator]();
  let pending: Promise<IteratorResult<string>> | undefined;
  let ended: SourceEnd;
  try {
    for (;;) {
      pending ??= nextChunk(iterator);
      const result = await nextOrTick(pending, reply.dueIn());
      if (result === TICK) {
        yield* emitDelta(reply);
        continue;
      }
      pending = undefined;
      if (result.done) {
        ended = "model";
        return undefined;
      }
      yield* applyChunk(reply, parser, result.value);
    }
  } catch (error) {
    // A pending next() means the model itself failed; otherwise a save did.
    ended = pending ? "model" : "save";
    return controller.signal.aborted ? undefined : toFailure(error);
  } finally {
    await closeSource(iterator, ended, controller);
  }
}

function makeTitle(message: string): string {
  return message.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX_LENGTH).trim();
}

/**
 * The chat owner's enabled skills. A failure must not fail the reply: it is
 * logged without any skill content and the reply goes on without skills.
 */
async function loadSkills(
  chatId: string,
): Promise<{ name: string; description: string; content: string }[]> {
  try {
    const chat = await getChat(chatId);
    if (!chat) {
      return [];
    }
    // Only a content prefix: the prompt shows short excerpts at most.
    return await listEnabledSkillsForPrompt(chat.user_id);
  } catch {
    console.error("Could not load the enabled skills; continuing without them");
    return [];
  }
}

const NO_PLUGINS: PluginGate = {
  tools: [],
  servers: [],
  notes: [],
  run: () => Promise.resolve({ ok: false, text: "", label: "" }),
};

/** The chat owner's tools. Like skills, a failure never fails the reply. */
async function loadPlugins(
  chatId: string,
  load: typeof loadPluginGate,
  signal: AbortSignal,
): Promise<PluginGate> {
  try {
    const chat = await getChat(chatId);
    return chat
      ? await load(chat.user_id, { callTools: modelCanCallTools(), signal })
      : NO_PLUGINS;
  } catch {
    console.error("Could not load the plugin tools; continuing without them");
    return NO_PLUGINS;
  }
}

/** What the system turn says about tools, if anything. */
function toolsNote(gate: PluginGate): string | undefined {
  if (gate.tools.length > 0) {
    return TOOL_RESULTS_WARNING;
  }
  if (gate.servers.length === 0 || modelCanCallTools()) {
    return undefined;
  }
  return `The user has connected these tool servers: ${gate.servers.join(", ")}. You cannot call them; never claim that you did.`;
}

async function prepareTurns(
  chatId: string,
  message: string,
  gate: PluginGate,
): Promise<{ turns: ChatTurn[]; known: Set<string> }> {
  const skillsChars = getSkillsChars();
  const [{ messages }, { files }, skills] = await Promise.all([
    listMessages(chatId, { limit: MAX_HISTORY_MESSAGES }),
    listFiles(chatId),
    skillsChars > 0 ? loadSkills(chatId) : Promise.resolve([]),
  ]);
  const history = messages
    .reverse()
    .filter((m) => m.content.trim() !== "")
    .map((m) => ({ role: m.role, content: m.content }));
  // After the files acknowledgment (an assistant turn) the next turn is a user.
  while (history[0]?.role === "assistant") {
    history.shift();
  }
  const turns = buildTurns({
    history,
    files: files.map((f) => ({ path: f.path, content: f.content })),
    userMessage: message,
    budget: getContextChars(),
    skills,
    skillsBudget: skillsChars,
    toolsNote: toolsNote(gate),
    reserved:
      gate.tools.length > 0
        ? JSON.stringify(gate.tools).length + TOOL_RESULTS_CHARS
        : 0,
  });
  return { turns, known: new Set(files.map((f) => f.path)) };
}

/**
 * Loads (and, for a new chat, names) the chat. Returns the opening events:
 * the `chat` snapshot, then `chat.title` when a new chat is named.
 */
async function openChat(input: GenerateReplyInput): Promise<HptStreamEvent[]> {
  const row = await getChat(input.chatId);
  if (!row) {
    throw new HttpError(404, "Chat not found");
  }
  const title = input.newChat ? makeTitle(input.message) : "";
  if (title) {
    await renameChat(input.chatId, title);
  }
  const opening = [
    event({ object: "chat", ...toChat(title ? { ...row, title } : row) }),
  ];
  if (title) {
    opening.push(
      event({ object: "chat.title", id: input.chatId, delta: title }),
    );
  }
  return opening;
}

/** Saves the user message and an empty streaming assistant message. */
async function insertMessages(chatId: string, message: string) {
  await insertMessage({
    chatId,
    role: "user",
    content: message,
    parts: [{ type: "text", text: message }],
    status: "done",
  });
  return insertMessage({
    chatId,
    role: "assistant",
    content: "",
    parts: [],
    status: "streaming",
  });
}

function outcome(
  aborted: boolean,
  failure: Failure | undefined,
  truncated: boolean,
): { status: HptMessageStatus; report?: Failure } {
  if (aborted) {
    return { status: "stopped" };
  }
  if (failure || truncated) {
    return { status: "error", report: failure ?? TRUNCATED };
  }
  return { status: "done" };
}

function linkSignal(signal: AbortSignal | undefined, abort: () => void) {
  if (signal?.aborted) {
    abort();
    return noop;
  }
  signal?.addEventListener("abort", abort, { once: true });
  return () => signal?.removeEventListener("abort", abort);
}

/**
 * Turns a user message into a stream of raw v0 stream events while saving the
 * user and assistant messages and every closed file block.
 *
 * Order: `chat` snapshot, `chat.title` (new chats), `message.parts.chunk`
 * deltas (throttled), and on failure a final `error` event. The user and the
 * (empty, streaming) assistant messages are saved before the `chat` event,
 * so a client that learns the chat id already finds them. All persistence
 * and the registry release happen before the final events are yielded, so a
 * consumer that stops reading after an error loses nothing.
 */
export async function* generateReply(
  input: GenerateReplyInput,
  deps: GenerateReplyDeps = {},
): AsyncGenerator<HptStreamEvent> {
  const model = deps.streamModel ?? streamModel;
  const { chatId } = input;
  const handle = acquireGeneration(chatId);
  const unlink = linkSignal(input.signal, () => handle.abort());

  let reply: ReplyState | undefined;
  let finalized = false;
  let crashed = false;
  let notified = false;
  const notifyFilesChanged = () => {
    if (notified || !reply?.saved) {
      return;
    }
    notified = true;
    try {
      deps.onFilesChanged?.(chatId);
    } catch (error) {
      console.error("onFilesChanged failed:", error);
    }
  };

  try {
    const opening = await openChat(input);
    const gate = await loadPlugins(
      chatId,
      deps.loadPluginGate ?? loadPluginGate,
      handle.signal,
    );
    const { turns, known } = await prepareTurns(chatId, input.message, gate);
    const assistant = await insertMessages(chatId, input.message);
    handle.setMessageId(assistant.id);
    reply = new ReplyState(chatId, assistant.id, known);
    yield* opening;
    yield* emitDelta(reply);

    const parser = createFileBlockParser();
    for (const note of gate.notes) {
      yield* applyChunk(reply, parser, `${note}\n\n`);
    }
    const failure = yield* streamInto(
      reply,
      parser,
      streamWithTools(turns, gate, { signal: handle.signal, stream: model }),
      handle,
    );
    await reply.apply(parser.end());

    const { status, report } = outcome(
      handle.signal.aborted,
      failure,
      reply.truncated,
    );
    reply.finish();
    await reply.save(status);
    finalized = true;
    notifyFilesChanged();
    handle.release();
    // The outcome is decided, so aborting now cannot change the status. Do it
    // before the last yields: a consumer may stop pulling after an error event
    // without calling return() (encodeEventStream does call it, best effort),
    // so `finally` may run late or never.
    handle.abort();
    unlink();

    yield* emitDelta(reply);
    if (report) {
      yield event({ object: "error", id: reply.messageId, ...report });
    }
  } catch (error) {
    crashed = true;
    throw error;
  } finally {
    unlink();
    const aborted = handle.signal.aborted;
    handle.abort();
    if (reply && !finalized) {
      // Last chance: never leave the message in "streaming".
      reply.finish();
      await reply
        .save(crashed && !aborted ? "error" : "stopped")
        .catch((error: unknown) => {
          console.error("Failed to finalize the assistant message:", error);
        });
    }
    notifyFilesChanged();
    handle.release();
  }
}
