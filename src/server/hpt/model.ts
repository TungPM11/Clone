import "server-only";

import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { HttpError } from "@/server/http/errors";

export const DEFAULT_MODEL_BASE_URL = "http://localhost:11434/v1";
export const DEFAULT_MODEL_NAME = "qwen2.5-coder:7b";
/** Max time to wait for response headers (connection phase); the stream itself has no timeout. */
export const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;

export interface ModelConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
}

export type ChatTurn = {
  role: "system" | "user" | "assistant";
  content: string;
};

export interface StreamModelOptions {
  signal?: AbortSignal;
  config?: ModelConfig;
  /** Milliseconds to wait for response headers. Default 30 000. */
  connectTimeoutMs?: number;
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

function isDefaultLocalUrl(baseUrl: string): boolean {
  return baseUrl === DEFAULT_MODEL_BASE_URL;
}

function unavailable(config: ModelConfig, detail: string): HttpError {
  const hint = isDefaultLocalUrl(config.baseUrl)
    ? ` Start Ollama ("ollama serve") and pull the model ("ollama pull ${config.model}").`
    : ` Check that the model server is running and serves "${config.model}".`;
  return new HttpError(
    503,
    `The model server at ${config.baseUrl} is unavailable: ${detail}.${hint}`,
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

/** Extract the content delta from one SSE line; returns "done" for [DONE]. */
function parseLine(line: string): string | "done" | undefined {
  if (!line.startsWith("data:")) {
    return undefined;
  }
  const data = line.slice(5).trim();
  if (data === "[DONE]") {
    return "done";
  }
  try {
    const content = JSON.parse(data)?.choices?.[0]?.delta?.content;
    return typeof content === "string" && content !== "" ? content : undefined;
  } catch {
    return undefined;
  }
}

/** POST the chat request; resolves to the response, null when the caller aborted. */
async function openStream(
  turns: ChatTurn[],
  config: ModelConfig,
  controller: AbortController,
  signal: AbortSignal | undefined,
  connectTimeoutMs: number,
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
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (signal?.aborted) {
      return null;
    }
    throw unavailable(
      config,
      timedOut
        ? "it did not respond in time"
        : (causeMessage(error) ?? "connection failed"),
    );
  } finally {
    clearTimeout(timer);
  }
  if (!(res.ok && res.body)) {
    await res.body?.cancel().catch(() => undefined);
    throw unavailable(config, `it answered HTTP ${res.status}`);
  }
  return res;
}

function causeMessage(error: unknown): string | undefined {
  return error instanceof Error && error.cause instanceof Error
    ? error.cause.message
    : undefined;
}

/** Read one chunk; null when the caller aborted, 503 when the connection dropped. */
async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  config: ModelConfig,
  signal: AbortSignal | undefined,
): Promise<ReadableStreamReadResult<Uint8Array> | null> {
  try {
    return await reader.read();
  } catch {
    if (signal?.aborted) {
      return null;
    }
    throw unavailable(config, "the connection was lost mid-response");
  }
}

/** Yield complete text lines from the body, buffering partial lines across chunks. */
async function* readLines(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  config: ModelConfig,
  signal: AbortSignal | undefined,
): AsyncGenerator<string, void, undefined> {
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const chunk = await readChunk(reader, config, signal);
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
  turns: ChatTurn[],
  opts: StreamModelOptions = {},
): AsyncGenerator<string, void, undefined> {
  const config = opts.config ?? getModelConfig();
  const { signal } = opts;
  if (signal?.aborted) {
    return;
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const res = await openStream(
      turns,
      config,
      controller,
      signal,
      opts.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS,
    );
    if (!res?.body) {
      return;
    }
    reader = res.body.getReader();
    for await (const line of readLines(reader, config, signal)) {
      const parsed = parseLine(line);
      if (parsed === "done") {
        return;
      }
      if (parsed !== undefined) {
        yield parsed;
      }
    }
  } finally {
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
    message: `The model "${config.model}" is not available at ${config.baseUrl}.${pull}`,
  };
}
