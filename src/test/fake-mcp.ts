import type { SafeFetch, SafeRequestInit } from "@/server/plugins/safe-fetch";

export interface FakeMcpOptions {
  /** Answer with an event stream that stays open, instead of JSON. */
  sse?: boolean;
  /** HTTP status of every request. */
  status?: number;
  /** tools/call never answers until the signal aborts. */
  hangCalls?: boolean;
  resultText?: string;
}

export interface FakeMcp {
  fetch: SafeFetch;
  requests: {
    method: string;
    params: unknown;
    headers: Record<string, string>;
  }[];
}

/** An MCP server with one read tool (`search`) and one write tool (`remove`). */
export function fakeMcp(options: FakeMcpOptions = {}): FakeMcp {
  const requests: FakeMcp["requests"] = [];
  const results: Record<string, unknown> = {
    initialize: { protocolVersion: "2025-06-18", capabilities: {} },
    "tools/list": {
      tools: [
        {
          name: "search",
          description: "Search the docs",
          inputSchema: { type: "object", properties: {} },
          annotations: { readOnlyHint: true },
        },
        { name: "remove", description: "Delete a page" },
      ],
    },
    "tools/call": {
      content: [{ type: "text", text: options.resultText ?? "found it" }],
    },
  };
  const hang = (signal?: AbortSignal) =>
    new Promise<Response>((_, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
  const answer = (init: SafeRequestInit): Promise<Response> => {
    const { id, method, params } = JSON.parse(init.body);
    requests.push({ method, params, headers: init.headers });
    if (options.status) {
      return Promise.resolve(new Response("no", { status: options.status }));
    }
    if (id === undefined) {
      return Promise.resolve(new Response(null, { status: 202 }));
    }
    if (method === "tools/call" && options.hangCalls) {
      return hang(init.signal);
    }
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id,
      result: results[method],
    });
    const headers = {
      "content-type": options.sse ? "text/event-stream" : "application/json",
      "mcp-session-id": "session-1",
    };
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(`event: message\r\ndata: ${body}\r\n\r\n`),
        );
      },
    });
    return Promise.resolve(
      new Response(options.sse ? stream : body, { headers }),
    );
  };
  return { requests, fetch: (_url, init) => answer(init) };
}
