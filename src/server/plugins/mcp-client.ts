import "server-only";

import { discardBody, readCappedBytes } from "./capped-read";
import { type SafeFetch, safeFetch } from "./safe-fetch";

/*
 * The three MCP calls this app needs, over Streamable HTTP: initialize,
 * tools/list and tools/call.
 * shortcut: no legacy SSE transport, OAuth, session DELETE or server
 * notifications; use the official SDK once one of those is needed.
 */

export const MCP_TIMEOUT_MS = 20_000;
const PROTOCOL_VERSION = "2025-06-18";
const MAX_RESPONSE_BYTES = 512_000;
const MAX_TOOL_PAGES = 3;

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Only true when the server says `readOnlyHint: true` itself. */
  readOnly: boolean;
}

/** Messages are safe to log: no URL, header or server text. */
export class McpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpError";
  }
}

export interface McpSession {
  listTools(signal?: AbortSignal): Promise<McpTool[]>;
  callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; text: string }>;
}

interface RpcMessage {
  id?: unknown;
  result?: Record<string, unknown>;
  error?: unknown;
}

function parseMessage(text: string): RpcMessage | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object"
      ? (value as RpcMessage)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The data of one server-sent event. */
const eventData = (event: string) =>
  event
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");

/** Reads an event stream until the answer to `id`; the server may keep it open. */
async function readEventStream(
  response: Response,
  id: number,
): Promise<RpcMessage | undefined> {
  const reader = response.body?.getReader();
  if (!reader) {
    return undefined;
  }
  const decoder = new TextDecoder();
  let buffer = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      size += value?.byteLength ?? 0;
      if (size > MAX_RESPONSE_BYTES) {
        throw new McpError("The MCP server's answer is too large");
      }
      buffer += done ? "\n\n" : decoder.decode(value, { stream: true });
      const events = buffer.replaceAll("\r", "").split("\n\n");
      buffer = events.pop() ?? "";
      const found = events
        .map((event) => parseMessage(eventData(event)))
        .find((message) => message?.id === id);
      if (found || done) {
        return found;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function readAnswer(
  response: Response,
  id: number,
  signal: AbortSignal,
): Promise<RpcMessage | undefined> {
  if (response.headers.get("content-type")?.includes("text/event-stream")) {
    return readEventStream(response, id);
  }
  const bytes = await readCappedBytes(response, MAX_RESPONSE_BYTES, signal);
  return parseMessage(new TextDecoder().decode(bytes));
}

function toTool(raw: unknown): McpTool | undefined {
  const tool = raw as {
    name?: unknown;
    description?: unknown;
    inputSchema?: unknown;
    annotations?: { readOnlyHint?: unknown };
  } | null;
  if (typeof tool?.name !== "string" || tool.name === "") {
    return undefined;
  }
  const schema = tool.inputSchema;
  return {
    name: tool.name,
    description: typeof tool.description === "string" ? tool.description : "",
    inputSchema:
      schema && typeof schema === "object"
        ? (schema as Record<string, unknown>)
        : { type: "object", properties: {} },
    readOnly: tool.annotations?.readOnlyHint === true,
  };
}

/** The text of a tools/call result; structured content when there is no text. */
function resultText(result: Record<string, unknown>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .map((part) => (part as { text?: unknown } | null)?.text)
    .filter((value): value is string => typeof value === "string")
    .join("\n");
  return text || JSON.stringify(result.structuredContent ?? "");
}

export async function openMcpSession(
  server: { url: string; headers: Record<string, string> },
  options: { fetch?: SafeFetch; signal?: AbortSignal } = {},
): Promise<McpSession> {
  const send = options.fetch ?? safeFetch;
  let sessionId: string | null = null;
  let nextId = 1;

  async function post(
    message: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Response> {
    const response = await send(server.url, {
      method: "POST",
      // The protocol headers come last: a stored header cannot replace them.
      headers: {
        ...server.headers,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL_VERSION,
        ...(sessionId && { "mcp-session-id": sessionId }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
      signal,
    });
    if (!response.ok) {
      await discardBody(response);
      throw new McpError(`The MCP server answered HTTP ${response.status}`);
    }
    sessionId = response.headers.get("mcp-session-id") ?? sessionId;
    return response;
  }

  const deadline = (signal?: AbortSignal) =>
    AbortSignal.any([
      AbortSignal.timeout(MCP_TIMEOUT_MS),
      ...(signal ? [signal] : []),
    ]);

  async function call(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const id = nextId++;
    const limit = deadline(signal);
    const response = await post({ id, method, params }, limit);
    const answer = await readAnswer(response, id, limit);
    if (!answer?.result) {
      throw new McpError(`The MCP server did not answer ${method}`);
    }
    return answer.result;
  }

  await call(
    "initialize",
    {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "hpt", version: "1.0" },
    },
    options.signal,
  );
  await discardBody(
    await post(
      { method: "notifications/initialized" },
      deadline(options.signal),
    ),
  );

  return {
    async listTools(signal) {
      const tools: McpTool[] = [];
      let cursor: unknown;
      for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
        const result = await call(
          "tools/list",
          cursor ? { cursor } : {},
          signal,
        );
        const list = Array.isArray(result.tools) ? result.tools : [];
        tools.push(...list.map(toTool).filter((tool) => tool !== undefined));
        cursor = result.nextCursor;
        if (!cursor) {
          break;
        }
      }
      return tools;
    },
    async callTool(name, args, signal) {
      const result = await call(
        "tools/call",
        { name, arguments: args },
        signal,
      );
      return { ok: result.isError !== true, text: resultText(result) };
    },
  };
}
