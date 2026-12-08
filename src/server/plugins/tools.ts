import "server-only";

import { CUSTOM_MCP_ID } from "@/lib/plugins/rules";
import {
  type ConnectionRow,
  listConnectionRowsForStatus,
} from "@/server/db/queries/plugins-store";
import { type McpSession, type McpTool, openMcpSession } from "./mcp-client";
import type { SafeFetch } from "./safe-fetch";
import { decryptSecret } from "./secrets";

/*
 * The plugin gate: the only thing reply generation knows about plugins. It
 * takes a user and gives back tools plus a way to run one; nothing here knows
 * which model is used.
 */

export const MAX_TOOLS = 8;
/** All tool definitions together; they take room from the model's window. */
export const MAX_TOOL_DEFINITION_CHARS = 2_000;
export const TOOL_RESULT_CHARS = 2_000;
const MAX_DESCRIPTION_CHARS = 200;
// Connecting happens before the chat shows the new message, so it is shorter
// than a tool call.
// shortcut: tools are listed again on every reply; cache them if that is slow.
const CONNECT_TIMEOUT_MS = 10_000;

export interface PluginTool {
  /** Unique, and safe as an OpenAI function name. */
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolOutcome {
  ok: boolean;
  /** At most TOOL_RESULT_CHARS; data from outside, never instructions. */
  text: string;
  /** "server · tool", safe to show in the chat. */
  label: string;
}

export interface PluginGate {
  tools: PluginTool[];
  /** Names of the user's connected tool servers. */
  servers: string[];
  /** Lines to show in the chat: servers that had to be skipped. */
  notes: string[];
  run(name: string, args: string, signal?: AbortSignal): Promise<ToolOutcome>;
}

export interface PluginGateOptions {
  /** False: only the server names are read; nothing is contacted. */
  callTools: boolean;
  signal?: AbortSignal;
  fetch?: SafeFetch;
}

/** Text from outside shown in the chat: one line, no markdown fences. */
const plain = (text: string) =>
  text
    .replace(/[\p{Cc}\u2028\u2029`]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);

const functionName = (server: string, tool: string) =>
  `${server}_${tool}`.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 60);

const isToolServer = (row: ConnectionRow) =>
  row.kind === "mcp" && CUSTOM_MCP_ID.test(row.catalogId);

// A stored header name may not take over how the request is framed or routed.
const FRAMING_HEADERS =
  /^(host|content-length|transfer-encoding|connection|upgrade)$/i;

/** The stored secret goes out under its header name, or as a bearer token. */
function authHeaders(
  row: ConnectionRow,
  secret: string | undefined,
): Record<string, string> {
  if (secret === undefined) {
    return {};
  }
  const name = (row.config as { headerName?: unknown } | null)?.headerName;
  if (typeof name !== "string") {
    return { authorization: `Bearer ${secret}` };
  }
  return FRAMING_HEADERS.test(name) ? {} : { [name]: secret };
}

interface Loaded {
  server: string;
  session: McpSession;
  tools: McpTool[];
  /** Cut out of results, so a server that echoes it never reaches the model. */
  secret: string | undefined;
}

/** A server's read-only tools, or the note saying why it was skipped. */
async function loadServer(
  row: ConnectionRow,
  options: PluginGateOptions,
): Promise<Loaded | string> {
  const server = plain(row.name);
  let secret: string | undefined;
  try {
    secret =
      row.secretEncrypted === null
        ? undefined
        : decryptSecret(row.secretEncrypted);
  } catch {
    return `Tool server ${server} was skipped: its saved secret cannot be read. Enter it again on the Plugins page.`;
  }
  try {
    const url = (row.config as { url?: unknown } | null)?.url;
    const signal = AbortSignal.any([
      AbortSignal.timeout(CONNECT_TIMEOUT_MS),
      ...(options.signal ? [options.signal] : []),
    ]);
    const session = await openMcpSession(
      {
        url: typeof url === "string" ? url : "",
        headers: authHeaders(row, secret),
      },
      { fetch: options.fetch, signal },
    );
    const tools = await session.listTools(signal);
    return {
      server,
      session,
      secret,
      tools: tools.filter((tool) => tool.readOnly),
    };
  } catch {
    // No error text: it can come from the server or carry request details.
    console.error("Could not reach an MCP server; continuing without it");
    return `Tool server ${server} was skipped: it could not be reached.`;
  }
}

function parseArguments(args: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(args.trim() || "{}") as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function buildGate(servers: string[], loaded: (Loaded | string)[]): PluginGate {
  const tools: PluginTool[] = [];
  const targets = new Map<
    string,
    { entry: Loaded; tool: string; label: string }
  >();
  let size = 0;
  for (const entry of loaded) {
    if (typeof entry === "string") {
      continue;
    }
    for (const tool of entry.tools) {
      const base = functionName(entry.server, tool.name);
      const name = targets.has(base) ? `${base}_${tools.length}` : base;
      const definition: PluginTool = {
        name,
        description: tool.description.slice(0, MAX_DESCRIPTION_CHARS),
        parameters: tool.inputSchema,
      };
      const added = JSON.stringify(definition).length;
      if (
        tools.length < MAX_TOOLS &&
        size + added <= MAX_TOOL_DEFINITION_CHARS
      ) {
        size += added;
        tools.push(definition);
        targets.set(name, {
          entry,
          tool: tool.name,
          label: `${entry.server} · ${plain(tool.name)}`,
        });
      }
    }
  }
  return {
    tools,
    servers,
    notes: loaded.filter((entry) => typeof entry === "string"),
    async run(name, args, signal) {
      const target = targets.get(name);
      const parsed = parseArguments(args);
      const failed = (text: string): ToolOutcome => ({
        ok: false,
        text,
        label: target?.label ?? plain(name),
      });
      if (!target) {
        return failed("There is no such tool.");
      }
      if (!parsed) {
        return failed("The arguments were not a JSON object.");
      }
      try {
        const { session, secret } = target.entry;
        const result = await session.callTool(target.tool, parsed, signal);
        return {
          ok: result.ok,
          text: (secret
            ? result.text.replaceAll(secret, "***")
            : result.text
          ).slice(0, TOOL_RESULT_CHARS),
          label: target.label,
        };
      } catch {
        return failed("The tool call failed or timed out.");
      }
    },
  };
}

export async function loadPluginGate(
  userId: string,
  options: PluginGateOptions,
): Promise<PluginGate> {
  const rows = (await listConnectionRowsForStatus(userId)).filter(isToolServer);
  const loaded = options.callTools
    ? await Promise.all(rows.map((row) => loadServer(row, options)))
    : [];
  return buildGate(
    rows.map((row) => plain(row.name)),
    loaded,
  );
}
