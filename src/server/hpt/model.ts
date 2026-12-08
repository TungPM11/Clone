import "server-only";

import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { HttpError } from "@/server/http/errors";
import {
  DEFAULT_CONTEXT_CHARS,
  DEFAULT_SKILLS_CHARS,
  MAX_CONTEXT_CHARS,
  MAX_SKILLS_CHARS,
  MIN_CONTEXT_CHARS,
  MIN_SKILLS_CHARS,
} from "./limits";

export const DEFAULT_MODEL_BASE_URL = "http://localhost:11434/v1";
export const DEFAULT_MODEL_NAME = "qwen2.5-coder:7b";
/** Max time for `checkModel` (GET /models), which answers fast even when cold. */
export const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
/**
 * `MODEL_IDLE_TIMEOUT_MS`: max time the model may stay silent. It bounds the
 * wait for the response headers (Ollama sends none until the model is loaded:
 * a cold load of a 7B model took 134 s on a 4 GB GPU laptop) and then the gap
 * between content deltas (including the first token). Time the caller spends
 * between deltas does not count. A refused connection fails at once anyway.
 */
export const DEFAULT_IDLE_TIMEOUT_MS = 180_000;

export interface ModelConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
}

export type ChatTurn = {
  role: "system" | "user" | "assistant";
  content: string;
};

export interface ToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/** A turn of a tool-calling exchange, besides the plain chat turns. */
export type ModelTurn =
  | ChatTurn
  | { role: "assistant"; content: string; tool_calls: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface StreamModelOptions {
  /** Functions the model may call (only sent when not empty). */
  tools?: ToolSpec[];
  /** Called once, after the stream ends, with the calls the model asked for. */
  onToolCalls?: (calls: ToolCall[]) => void;
  signal?: AbortSignal;
  config?: ModelConfig;
  /** Milliseconds to wait for response headers. Default: the idle timeout. */
  connectTimeoutMs?: number;
  /** Milliseconds without a content delta after the headers. Default: env or 180 000. */
  idleTimeoutMs?: number;
}

export type ModelCheckResult =
  | { ok: true }
  | { ok: false; reason: "unreachable" | "model-missing"; message: string };

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function getModelConfig(
  env: NodeJS.ProcessEnv = process.env,
): ModelConfig {
  return {
    baseUrl: (clean(env.MODEL_BASE_URL) ?? DEFAULT_MODEL_BASE_URL).replace(
      /\/+$/,
      "",
    ),
    model: clean(env.MODEL_NAME) ?? DEFAULT_MODEL_NAME,
    apiKey: clean(env.MODEL_API_KEY),
  };
}

/** `MODEL_TOOLS=1`: the configured model can call tools. Default: it cannot. */
export function modelCanCallTools(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return clean(env.MODEL_TOOLS) === "1";
}

export function getModelIdleTimeoutMs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const value = Number(clean(env.MODEL_IDLE_TIMEOUT_MS));
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_IDLE_TIMEOUT_MS;
}

let warnedContextChars = false;

/**
 * `MODEL_CONTEXT_CHARS`: the prompt budget (see `DEFAULT_CONTEXT_CHARS`). An
 * integer between MIN_ and MAX_CONTEXT_CHARS; anything else falls back to the
 * default (logged once per process). Empty means unset.
 */
export function getContextChars(env: NodeJS.ProcessEnv = process.env): number {
  const raw = clean(env.MODEL_CONTEXT_CHARS);
  if (raw === undefined) {
    return DEFAULT_CONTEXT_CHARS;
  }
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (value >= MIN_CONTEXT_CHARS && value <= MAX_CONTEXT_CHARS) {
    return value;
  }
  if (!warnedContextChars) {
    warnedContextChars = true;
    console.warn(
      `Ignoring MODEL_CONTEXT_CHARS="${raw}": expected an integer from ${MIN_CONTEXT_CHARS} to ${MAX_CONTEXT_CHARS}. Using ${DEFAULT_CONTEXT_CHARS}.`,
    );
  }
  return DEFAULT_CONTEXT_CHARS;
}

export function resetContextCharsWarningForTests(): void {
  warnedContextChars = false;
}

let warnedSkillsChars = false;

/**
 * `SKILLS_CHARS`: the prompt budget of the enabled skills (see
 * `DEFAULT_SKILLS_CHARS`). An integer between MIN_ and MAX_SKILLS_CHARS (0
 * disables skills); anything else falls back to the default (logged once per
 * process). Empty means unset.
 */
export function getSkillsChars(env: NodeJS.ProcessEnv = process.env): number {
  const raw = clean(env.SKILLS_CHARS);
  if (raw === undefined) {
    return DEFAULT_SKILLS_CHARS;
  }
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (value >= MIN_SKILLS_CHARS && value <= MAX_SKILLS_CHARS) {
    return value;
  }
  if (!warnedSkillsChars) {
    warnedSkillsChars = true;
    console.warn(
      `Ignoring SKILLS_CHARS="${raw}": expected an integer from ${MIN_SKILLS_CHARS} to ${MAX_SKILLS_CHARS}. Using ${DEFAULT_SKILLS_CHARS}.`,
    );
  }
  return DEFAULT_SKILLS_CHARS;
}

export function resetSkillsCharsWarningForTests(): void {
  warnedSkillsChars = false;
}

function isDefaultLocalUrl(baseUrl: string): boolean {
  return baseUrl === DEFAULT_MODEL_BASE_URL;
}

/** The base URL for messages: never with `user:password@`. */
export function displayUrl(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    url.username = "";
    url.password = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return baseUrl.replace(/\/\/[^/]*@/, "//");
  }
}

const MAX_SERVER_ERROR_CHARS = 300;

/** The text of an OpenAI/Ollama `error` field (string or `{ message }`). */
function errorText(error: unknown): string | undefined {
  const raw =
    typeof error === "string"
      ? error
      : (error as { message?: unknown } | null)?.message;
  if (typeof raw !== "string" || raw.trim() === "") {
    return error ? "unknown error" : undefined;
  }
  return raw.trim().slice(0, MAX_SERVER_ERROR_CHARS);
}

/** An error the model server reported itself (e.g. its runner crashed). */
function serverError(config: ModelConfig, text: string): HttpError {
  return new HttpError(
    503,
    `The model at ${displayUrl(config.baseUrl)} reported an error: ${text}. The reply was cancelled. Try again; if it keeps happening, the model may not fit in memory: try a smaller model (MODEL_NAME).`,
    API_ERROR_CODES.modelUnavailable,
  );
}

function unavailable(config: ModelConfig, detail: string): HttpError {
  const hint = isDefaultLocalUrl(config.baseUrl)
    ? ` Start Ollama ("ollama serve") and pull the model ("ollama pull ${config.model}").`
    : ` Check that the model server is running and serves "${config.model}".`;
  return new HttpError(
    503,
    `The model server at ${displayUrl(config.baseUrl)} is unavailable: ${detail}.${hint}`,
    API_ERROR_CODES.modelUnavailable,
  );
}

function headers(config: ModelConfig, json: boolean): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) {
    h["content-type"] = "application/json";
  }
  if (config.apiKey) {
    h.authorization = `Bearer ${config.apiKey}`;
  }
  return h;
}

type ParsedLine = string | "done" | { error: string } | undefined;

type ToolCallDelta = {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
};

/** Joins the pieces of streamed tool calls (the arguments come in parts). */
function collectToolCalls(calls: ToolCall[], deltas: ToolCallDelta[]): void {
  for (const delta of deltas) {
    const index = delta.index ?? calls.length;
    const call: ToolCall = calls[index] ?? {
      id: delta.id ?? `call_${index}`,
      type: "function",
      function: { name: "", arguments: "" },
    };
    calls[index] = call;
    call.function.name ||= delta.function?.name ?? "";
    call.function.arguments += delta.function?.arguments ?? "";
  }
}

/**
 * Extract the content delta from one SSE line; "done" for [DONE] and
 * `{ error }` when the server reports an error mid-stream. A thinking model's
 * reasoning-only delta is "": output that keeps the stream alive but is never
 * part of the reply. Ollama calls it `reasoning`, others `reasoning_content`.
 * Tool call pieces are added to `calls` and count the same as thinking.
 */
function parseLine(line: string, calls: ToolCall[]): ParsedLine {
  if (!line.startsWith("data:")) {
    return undefined;
  }
  const data = line.slice(5).trim();
  if (data === "[DONE]") {
    return "done";
  }
  let json: {
    error?: unknown;
    choices?: {
      delta?: {
        content?: unknown;
        reasoning?: unknown;
        reasoning_content?: unknown;
        tool_calls?: ToolCallDelta[];
      };
    }[];
  };
  try {
    json = JSON.parse(data);
  } catch {
    return undefined;
  }
  const error = errorText(json?.error);
  if (error) {
    return { error };
  }
  const delta = json?.choices?.[0]?.delta;
  const toolCalls = Array.isArray(delta?.tool_calls) ? delta.tool_calls : [];
  collectToolCalls(calls, toolCalls);
  if (typeof delta?.content === "string" && delta.content !== "") {
    return delta.content;
  }
  return delta?.reasoning || delta?.reasoning_content || toolCalls.length > 0
    ? ""
    : undefined;
}

/** A 200 answer that is a JSON error instead of an event stream. */
async function rejectJsonError(res: Response, config: ModelConfig) {
  if (!res.headers.get("content-type")?.includes("application/json")) {
    return;
  }
  const body = await res.text().catch(() => "");
  let text: string | undefined;
  try {
    text = errorText(JSON.parse(body)?.error);
  } catch {
    text = undefined;
  }
  throw serverError(config, text ?? "it answered with JSON, not a stream");
}

/** POST the chat request; resolves to the response, null when the caller aborted. */
async function openStream(
  turns: ModelTurn[],
  config: ModelConfig,
  controller: AbortController,
  signal: AbortSignal | undefined,
  connectTimeoutMs: number,
  tools: ToolSpec[] | undefined,
): Promise<Response | null> {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, connectTimeoutMs);
  let res: Response;
  try {
    res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: headers(config, true),
      body: JSON.stringify({
        model: config.model,
        messages: turns,
        stream: true,
        ...(tools?.length && { tools }),
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (signal?.aborted) {
      return null;
    }
    if (timedOut) {
      throw new HttpError(
        503,
        `The model at ${displayUrl(config.baseUrl)} did not start answering within ${connectTimeoutMs / 1000} s. Loading a model can take minutes on slow hardware: try again (it stays loaded for a while), use a smaller model (MODEL_NAME) or raise MODEL_IDLE_TIMEOUT_MS.`,
        API_ERROR_CODES.modelUnavailable,
      );
    }
    throw unavailable(config, causeMessage(error) ?? "connection failed");
  } finally {
    clearTimeout(timer);
  }
  if (!(res.ok && res.body)) {
    await res.body?.cancel().catch(() => undefined);
    throw unavailable(config, `it answered HTTP ${res.status}`);
  }
  await rejectJsonError(res, config);
  return res;
}

function causeMessage(error: unknown): string | undefined {
  return error instanceof Error && error.cause instanceof Error
    ? error.cause.message
    : undefined;
}

/** Aborts the request when no content delta arrives in time. */
interface IdleWatch {
  arm(): void;
  disarm(): void;
  /** True once the timer fired (the request is aborted then). */
  readonly fired: boolean;
  readonly ms: number;
}

function createIdleWatch(ms: number, controller: AbortController): IdleWatch {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fired = false;
  const disarm = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  return {
    arm() {
      disarm();
      timer = setTimeout(() => {
        fired = true;
        controller.abort();
      }, ms);
    },
    disarm,
    get fired() {
      return fired;
    },
    ms,
  };
}

function idleError(config: ModelConfig, ms: number): HttpError {
  return new HttpError(
    503,
    `The model at ${displayUrl(config.baseUrl)} stopped sending output for ${ms / 1000} s, so the reply was cancelled. The model server may be overloaded or stuck: try again, use a smaller model (MODEL_NAME) or raise MODEL_IDLE_TIMEOUT_MS.`,
    API_ERROR_CODES.modelUnavailable,
  );
}

/** Read one chunk; null when the caller aborted, 503 when the connection dropped or went idle. */
async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  config: ModelConfig,
  signal: AbortSignal | undefined,
  idle: IdleWatch,
): Promise<ReadableStreamReadResult<Uint8Array> | null> {
  try {
    return await reader.read();
  } catch {
    if (signal?.aborted) {
      return null;
    }
    if (idle.fired) {
      throw idleError(config, idle.ms);
    }
    throw unavailable(config, "the connection was lost mid-response");
  }
}

/** Yield complete text lines from the body, buffering partial lines across chunks. */
async function* readLines(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  config: ModelConfig,
  signal: AbortSignal | undefined,
  idle: IdleWatch,
): AsyncGenerator<string, void, undefined> {
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const chunk = await readChunk(reader, config, signal, idle);
    if (!chunk) {
      return;
    }
    buffer += chunk.done
      ? decoder.decode()
      : decoder.decode(chunk.value, { stream: true });
    const lines = buffer.split("\n");
    buffer = chunk.done ? "" : (lines.pop() ?? "");
    for (const raw of lines) {
      yield raw.endsWith(String.fromCharCode(13)) ? raw.slice(0, -1) : raw;
    }
    if (chunk.done) {
      return;
    }
  }
}

export async function* streamModel(
  turns: ModelTurn[],
  opts: StreamModelOptions = {},
): AsyncGenerator<string, void, undefined> {
  const config = opts.config ?? getModelConfig();
  const { signal } = opts;
  if (signal?.aborted) {
    return;
  }

  const controller = new AbortController();
  const idle = createIdleWatch(
    opts.idleTimeoutMs ?? getModelIdleTimeoutMs(),
    controller,
  );
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const res = await openStream(
      turns,
      config,
      controller,
      signal,
      opts.connectTimeoutMs ?? idle.ms,
      opts.tools,
    );
    if (!res?.body) {
      return;
    }
    reader = res.body.getReader();
    // Starts after the headers (the connect timeout covers the time before)
    // and only runs while waiting on the model, not while the caller works.
    idle.arm();
    const calls: ToolCall[] = [];
    for await (const line of readLines(reader, config, signal, idle)) {
      const parsed = parseLine(line, calls);
      if (parsed === "done") {
        break;
      }
      if (typeof parsed === "object") {
        throw serverError(config, parsed.error);
      }
      if (parsed !== undefined) {
        idle.disarm();
        // "" (thinking) restarts the timer below without yielding anything.
        yield* [parsed].filter(Boolean);
        idle.arm();
      }
    }
    // `filter`: a server may number the calls with gaps.
    opts.onToolCalls?.(calls.filter(Boolean));
  } finally {
    idle.disarm();
    signal?.removeEventListener("abort", onAbort);
    controller.abort();
    await reader?.cancel().catch(() => undefined);
  }
}

export async function checkModel(
  config: ModelConfig = getModelConfig(),
): Promise<ModelCheckResult> {
  const unreachable = (detail: string): ModelCheckResult => ({
    ok: false,
    reason: "unreachable",
    message: unavailable(config, detail).message,
  });
  let ids: string[];
  try {
    const res = await fetch(`${config.baseUrl}/models`, {
      headers: headers(config, false),
      signal: AbortSignal.timeout(DEFAULT_CONNECT_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return unreachable(`it answered HTTP ${res.status}`);
    }
    const json = (await res.json()) as { data?: { id?: unknown }[] };
    ids = (json.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => typeof id === "string");
  } catch {
    return unreachable("connection failed");
  }

  const wanted = config.model.includes(":")
    ? [config.model]
    : [config.model, `${config.model}:latest`];
  if (ids.some((id) => wanted.includes(id))) {
    return { ok: true };
  }
  const pull = ` If you use Ollama, run "ollama pull ${config.model}".`;
  return {
    ok: false,
    reason: "model-missing",
    message: `The model "${config.model}" is not available at ${displayUrl(config.baseUrl)}.${pull}`,
  };
}
