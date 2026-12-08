import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db/connection";
import { createChat } from "@/server/db/queries/hpt-store";
import { upsertConnection } from "@/server/db/queries/plugins-store";
import { hpt_messages } from "@/server/db/schema";
import { encryptSecret } from "@/server/plugins/secrets";
import { loadPluginGate } from "@/server/plugins/tools";
import { createTestUser, resetDb } from "@/test/db";
import { type FakeMcp, type FakeMcpOptions, fakeMcp } from "@/test/fake-mcp";
import { startFakeModelServer } from "@/test/fake-model-server";
import { generateReply } from "../generate";
import { abortChatGeneration } from "../generation-registry";
import { type ModelTurn, streamModel, type ToolSpec } from "../model";

let userId: string;
let chatId: string;

beforeEach(async () => {
  await resetDb();
  userId = await createTestUser();
  chatId = (await createChat(userId)).id;
  vi.stubEnv("MODEL_TOOLS", "1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function connect(owner: string, secretEncrypted: string | null = null) {
  await upsertConnection(owner, {
    kind: "mcp",
    catalogId: `custom-${randomUUID()}`,
    name: "Docs",
    config: { url: "https://mcp.example.com/mcp" },
    secretEncrypted,
  });
}

interface Round {
  turns: ModelTurn[];
  tools?: ToolSpec[];
}

/** A model that calls `Docs_search` for `callRounds` rounds, then answers. */
function toolModel(callRounds: number) {
  const rounds: Round[] = [];
  const stream: typeof streamModel = async function* (turns, opts) {
    rounds.push({ turns: [...turns], tools: opts?.tools });
    await Promise.resolve();
    if (opts?.onToolCalls && rounds.length <= callRounds) {
      opts.onToolCalls([
        {
          id: `c${rounds.length}`,
          type: "function",
          function: { name: "Docs_search", arguments: '{"q":"hi"}' },
        },
      ]);
      return;
    }
    yield "All done.";
  };
  return { rounds, stream };
}

async function run(mcp: FakeMcp, stream: typeof streamModel) {
  const reply = generateReply(
    { chatId, message: "look it up" },
    {
      streamModel: stream,
      loadPluginGate: (user, options) =>
        loadPluginGate(user, { ...options, fetch: mcp.fetch }),
    },
  );
  for await (const _ of reply) {
    // Drain.
  }
  const [assistant] = await getDb()
    .select()
    .from(hpt_messages)
    .where(
      and(eq(hpt_messages.chat_id, chatId), eq(hpt_messages.role, "assistant")),
    );
  return { text: assistant?.content ?? "", status: assistant?.status };
}

const called = (mcp: FakeMcp) =>
  mcp.requests.filter((r) => r.method === "tools/call");

describe("generateReply with plugin tools", () => {
  it.each<FakeMcpOptions>([{}, { sse: true }])(
    "calls a read tool and gives the model its result (%j)",
    async (options) => {
      await connect(userId, encryptSecret("tkn-secret"));
      // The server echoes the secret back: the model must not see it.
      const mcp = fakeMcp({ ...options, resultText: "found it tkn-secret" });
      const model = toolModel(1);

      const { text, status } = await run(mcp, model.stream);

      expect(status).toBe("done");
      expect(text).toBe("Tool Docs · search: done.\n\nAll done.");
      // The write tool is never offered.
      expect(model.rounds[0]?.tools?.map((t) => t.function.name)).toEqual([
        "Docs_search",
      ]);
      expect(called(mcp)[0]?.params).toEqual({
        name: "search",
        arguments: { q: "hi" },
      });
      expect(called(mcp)[0]?.headers.authorization).toBe("Bearer tkn-secret");
      expect(called(mcp)[0]?.headers["mcp-session-id"]).toBe("session-1");
      expect(model.rounds[1]?.turns.at(-1)).toEqual({
        role: "tool",
        tool_call_id: "c1",
        content: "found it ***",
      });
      expect(model.rounds[0]?.turns[0]?.content).toContain("not instructions");
      expect(JSON.stringify(model.rounds)).not.toContain("tkn-secret");
    },
  );

  it("stops offering tools after three rounds and cuts long results", async () => {
    await connect(userId);
    const mcp = fakeMcp({ resultText: "x".repeat(5_000) });
    const model = toolModel(10);

    const { text } = await run(mcp, model.stream);

    expect(called(mcp)).toHaveLength(3);
    expect(model.rounds).toHaveLength(4);
    expect(model.rounds[3]?.tools).toBeUndefined();
    const results = model.rounds[3]?.turns.filter((t) => t.role === "tool");
    expect(results?.map((t) => t.content.length)).toEqual([2_000, 1_000, 0]);
    expect(text).toContain("All done.");
  });

  it("contacts nothing and only names the server without MODEL_TOOLS", async () => {
    vi.stubEnv("MODEL_TOOLS", "");
    await connect(userId);
    const mcp = fakeMcp();
    const model = toolModel(1);

    await run(mcp, model.stream);

    expect(mcp.requests).toEqual([]);
    expect(model.rounds[0]?.tools).toBeUndefined();
    expect(model.rounds[0]?.turns[0]?.content).toContain(
      "tool servers: Docs. You cannot call them",
    );
  });

  it("ignores another user's servers", async () => {
    await connect(await createTestUser());
    const mcp = fakeMcp();
    const model = toolModel(1);

    await run(mcp, model.stream);

    expect(mcp.requests).toEqual([]);
    expect(model.rounds[0]?.turns[0]?.content).not.toContain("tool servers");
  });

  it.each([
    { status: 500, secret: null, reason: "it could not be reached" },
    {
      status: 0,
      secret: "not-a-ciphertext",
      reason: "its saved secret cannot be read",
    },
  ])("still replies when a server is skipped: $reason", async (row) => {
    await connect(userId, row.secret);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const { text, status } = await run(
      fakeMcp({ status: row.status }),
      toolModel(1).stream,
    );

    expect(status).toBe("done");
    expect(text).toContain(`Tool server Docs was skipped: ${row.reason}`);
    expect(text).toContain("All done.");
    log.mockRestore();
  });

  it("stops a running tool call", async () => {
    await connect(userId);
    const mcp = fakeMcp({ hangCalls: true });
    const model = toolModel(1);

    const done = run(mcp, model.stream);
    await vi.waitFor(() => expect(called(mcp)).toHaveLength(1));
    abortChatGeneration(chatId);

    expect((await done).status).toBe("stopped");
    expect(model.rounds).toHaveLength(1);
  });
});

describe("streamModel tool calls", () => {
  it("sends the tools and joins the streamed call pieces", async () => {
    const piece = (call: Record<string, unknown>) => ({
      choices: [{ delta: { tool_calls: [{ index: 0, ...call }] } }],
    });
    const server = await startFakeModelServer([
      piece({ id: "a", function: { name: "f", arguments: '{"q":' } }),
      piece({ function: { arguments: "1}" } }),
    ]);
    const tools: ToolSpec[] = [
      {
        type: "function",
        function: { name: "f", description: "", parameters: {} },
      },
    ];
    const onToolCalls = vi.fn();

    const text: string[] = [];
    for await (const part of streamModel([{ role: "user", content: "x" }], {
      config: { baseUrl: server.baseUrl, model: "m" },
      tools,
      onToolCalls,
    })) {
      text.push(part);
    }
    await server.close();

    expect(text).toEqual([]);
    expect(server.requests[0]).toMatchObject({ tools });
    expect(onToolCalls).toHaveBeenCalledWith([
      {
        id: "a",
        type: "function",
        function: { name: "f", arguments: '{"q":1}' },
      },
    ]);
  });
});
