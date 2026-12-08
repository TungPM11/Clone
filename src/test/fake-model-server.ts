import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

/** A content delta, or a raw object (error, reasoning) sent as an SSE data line. */
export type FakeModelStep =
  | string
  | { error: unknown }
  | { choices: unknown[] };
export type FakeModelScript =
  | FakeModelStep[]
  | { status: number; body: string; contentType?: string };

export interface FakeModelServerOptions {
  /** Delay in ms before each content chunk is written. */
  chunkDelayMs?: number;
  /** Write every SSE line in two TCP writes (split mid-line). */
  splitLines?: boolean;
  /** Keep the stream open after the last delta (no [DONE], no end). */
  hang?: boolean;
  /** Model ids served by GET /models. Default: ["qwen2.5-coder:7b"]. */
  models?: string[];
  /** When set, GET /models answers with this status and no model list. */
  modelsStatus?: number;
}

export interface FakeModelServer {
  /** e.g. http://127.0.0.1:12345/v1 */
  baseUrl: string;
  /** Parsed JSON bodies of received POST /chat/completions requests. */
  requests: unknown[];
  /** Authorization headers of received chat requests. */
  authHeaders: (string | undefined)[];
  /** Number of chat responses whose connection is still open. */
  openConnections(): number;
  close(): Promise<void>;
}

function stepPayload(step: FakeModelStep): string {
  return JSON.stringify(
    typeof step === "string"
      ? { choices: [{ delta: { content: step } }] }
      : step,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export async function startFakeModelServer(
  script: FakeModelScript,
  options: FakeModelServerOptions = {},
): Promise<FakeModelServer> {
  const requests: unknown[] = [];
  const authHeaders: (string | undefined)[] = [];
  const sockets = new Set<import("node:net").Socket>();
  let open = 0;

  async function write(res: ServerResponse, line: string) {
    if (options.splitLines && line.length > 4) {
      const mid = Math.floor(line.length / 2);
      res.write(line.slice(0, mid));
      await sleep(5);
      res.write(line.slice(mid));
    } else {
      res.write(line);
    }
  }

  async function handleChat(req: IncomingMessage, res: ServerResponse) {
    requests.push(parseJson(await readBody(req)));
    authHeaders.push(req.headers.authorization);

    if (!Array.isArray(script)) {
      res.writeHead(script.status, {
        "content-type": script.contentType ?? "application/json",
      });
      res.end(script.body);
      return;
    }

    open += 1;
    let closed = false;
    res.on("close", () => {
      closed = true;
      open -= 1;
    });
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    });
    res.flushHeaders();
    await write(res, ": keep-alive\n\n");
    for (const delta of script) {
      if (options.chunkDelayMs) {
        await sleep(options.chunkDelayMs);
      }
      if (closed) {
        return;
      }
      await write(res, `data: ${stepPayload(delta)}\n\n`);
    }
    if (options.hang) {
      return;
    }
    if (!closed) {
      await write(res, "data: [DONE]\n\n");
      res.end();
    }
  }

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/v1/models") {
      if (options.modelsStatus) {
        res.writeHead(options.modelsStatus, { "content-type": "text/plain" });
        res.end("error");
        return;
      }
      const ids = options.models ?? ["qwen2.5-coder:7b"];
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          data: ids.map((id) => ({ id, object: "model" })),
        }),
      );
      return;
    }
    if (req.method === "POST" && path === "/v1/chat/completions") {
      handleChat(req, res).catch(() => res.destroy());
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });

  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    authHeaders,
    openConnections: () => open,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) {
          s.destroy();
        }
        server.close(() => resolve());
      }),
  };
}
