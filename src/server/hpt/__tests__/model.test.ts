import { afterEach, describe, expect, it, vi } from "vitest";
import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { HttpError } from "@/server/http/errors";
import {
  type FakeModelServer,
  startFakeModelServer,
} from "@/test/fake-model-server";
import {
  DEFAULT_CONTEXT_CHARS,
  DEFAULT_SKILLS_CHARS,
  MAX_CONTEXT_CHARS,
  MIN_CONTEXT_CHARS,
} from "../limits";
import {
  type ChatTurn,
  checkModel,
  getContextChars,
  getModelConfig,
  getModelIdleTimeoutMs,
  getSkillsChars,
  type ModelConfig,
  resetContextCharsWarningForTests,
  resetSkillsCharsWarningForTests,
  streamModel,
} from "../model";

const env = (vars: Record<string, string>): NodeJS.ProcessEnv => ({
  NODE_ENV: "test",
  ...vars,
});
const turns: ChatTurn[] = [{ role: "user", content: "hi" }];
const servers: FakeModelServer[] = [];

async function start(...args: Parameters<typeof startFakeModelServer>) {
  const s = await startFakeModelServer(...args);
  servers.push(s);
  return s;
}
const cfg = (
  s: FakeModelServer,
  extra?: Partial<ModelConfig>,
): ModelConfig => ({
  baseUrl: s.baseUrl,
  model: "qwen2.5-coder:7b",
  ...extra,
});

async function collect(it: AsyncIterable<string>) {
  const out: string[] = [];
  for await (const d of it) {
    out.push(d);
  }
  return out;
}

async function waitFor(cond: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

describe("getModelConfig", () => {
  it("uses defaults http://localhost:11434/v1 and qwen2.5-coder:7b", () => {
    expect(getModelConfig(env({}))).toEqual({
      baseUrl: "http://localhost:11434/v1",
      model: "qwen2.5-coder:7b",
      apiKey: undefined,
    });
  });

  it("trims values and treats empty strings as unset", () => {
    expect(
      getModelConfig(
        env({
          MODEL_BASE_URL: "  http://x:1/v1/ ",
          MODEL_NAME: "  ",
          MODEL_API_KEY: " k ",
        }),
      ),
    ).toEqual({
      baseUrl: "http://x:1/v1",
      model: "qwen2.5-coder:7b",
      apiKey: "k",
    });
    expect(
      getModelConfig(env({ MODEL_BASE_URL: "", MODEL_API_KEY: "" })).apiKey,
    ).toBeUndefined();
  });
});

describe("streamModel", () => {
  it("streamModel yields deltas in order", async () => {
    const s = await start(["Hel", "lo", " world"]);
    expect(await collect(streamModel(turns, { config: cfg(s) }))).toEqual([
      "Hel",
      "lo",
      " world",
    ]);
    expect(s.requests[0]).toEqual({
      model: "qwen2.5-coder:7b",
      messages: turns,
      stream: true,
    });
    expect(s.authHeaders[0]).toBeUndefined();
  });

  it("sends the bearer token only when an api key is set", async () => {
    const s = await start(["a"]);
    await collect(streamModel(turns, { config: cfg(s, { apiKey: "sekret" }) }));
    expect(s.authHeaders[0]).toBe("Bearer sekret");
  });

  it("parses lines split across network chunks", async () => {
    const s = await start(["abc", "déf", "ghi"], { splitLines: true });
    expect(await collect(streamModel(turns, { config: cfg(s) }))).toEqual([
      "abc",
      "déf",
      "ghi",
    ]);
  });

  it("ignores empty deltas, role-only chunks and comments", async () => {
    const body = [
      ": comment",
      "",
      'data: {"choices":[{"delta":{"role":"assistant"}}]}',
      'data: {"choices":[]}',
      "data: not-json",
      'data: {"choices":[{"delta":{"content":"ok"}}]}',
      "data: [DONE]",
      'data: {"choices":[{"delta":{"content":"after"}}]}',
      "",
    ].join("\n");
    const s = await start({
      status: 200,
      body,
      contentType: "text/event-stream",
    });
    expect(await collect(streamModel(turns, { config: cfg(s) }))).toEqual([
      "ok",
    ]);
  });

  it("aborting the signal stops iteration and closes the connection", async () => {
    const s = await start(["a", "b", "c", "d"], {
      chunkDelayMs: 40,
      hang: true,
    });
    const ac = new AbortController();
    const out: string[] = [];
    for await (const d of streamModel(turns, {
      config: cfg(s),
      signal: ac.signal,
    })) {
      out.push(d);
      if (out.length === 1) {
        ac.abort();
      }
    }
    expect(out.length).toBeLessThan(4);
    await waitFor(() => s.openConnections() === 0);
    expect(s.openConnections()).toBe(0);
  });

  it("an already-aborted signal ends without throwing", async () => {
    const s = await start(["a"]);
    const ac = new AbortController();
    ac.abort();
    expect(
      await collect(streamModel(turns, { config: cfg(s), signal: ac.signal })),
    ).toEqual([]);
  });

  it("return() on the iterator aborts the request", async () => {
    const s = await start(["a", "b", "c"], { chunkDelayMs: 30, hang: true });
    const it = streamModel(turns, { config: cfg(s) })[Symbol.asyncIterator]();
    expect((await it.next()).value).toBe("a");
    expect(s.openConnections()).toBe(1);
    await it.return?.();
    await waitFor(() => s.openConnections() === 0);
    expect(s.openConnections()).toBe(0);
  });

  it("streamModel to a closed port throws HttpError 503 with modelUnavailable", async () => {
    const s = await start(["a"]);
    const config = cfg(s);
    await s.close();
    const err = await collect(streamModel(turns, { config })).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(503);
    expect(err.code).toBe(API_ERROR_CODES.modelUnavailable);
  });

  it("default localhost URL error explains how to start Ollama", async () => {
    const err = await collect(
      streamModel(turns, {
        config: { baseUrl: "http://localhost:11434/v1", model: "m" },
        connectTimeoutMs: 5000,
      }),
    ).catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.message).toContain("ollama serve");
    expect(err.message).toContain("ollama pull m");
  });

  it("non-2xx maps to 503 without leaking the api key", async () => {
    const s = await start({ status: 500, body: "boom sekret" });
    const err = await collect(
      streamModel(turns, { config: cfg(s, { apiKey: "sekret" }) }),
    ).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(503);
    expect(err.code).toBe(API_ERROR_CODES.modelUnavailable);
    expect(err.message).toContain("500");
    expect(err.message).not.toContain("sekret");
  });

  it("an error object sent mid-stream becomes a 503 (not a finished reply)", async () => {
    const s = await start(["Hello", { error: "model runner has crashed" }]);
    const got: string[] = [];
    const err = await (async () => {
      for await (const d of streamModel(turns, { config: cfg(s) })) {
        got.push(d);
      }
    })().catch((e) => e);
    expect(got).toEqual(["Hello"]);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(503);
    expect(err.code).toBe(API_ERROR_CODES.modelUnavailable);
    expect(err.message).toContain("model runner has crashed");
  });

  it("reads the message of an error object of the form { message }", async () => {
    const s = await start([{ error: { message: "out of memory" } }]);
    const err = await collect(streamModel(turns, { config: cfg(s) })).catch(
      (e) => e,
    );
    expect(err.status).toBe(503);
    expect(err.message).toContain("out of memory");
  });

  it("a 200 answer with a JSON error body instead of a stream is a 503", async () => {
    const s = await start({
      status: 200,
      body: JSON.stringify({ error: { message: "model failed to load" } }),
    });
    const err = await collect(streamModel(turns, { config: cfg(s) })).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(503);
    expect(err.message).toContain("model failed to load");
  });

  it("never shows user:password from the base URL in error messages", async () => {
    const s = await start(["a"]);
    const url = new URL(s.baseUrl);
    await s.close();
    url.username = "user";
    url.password = "hunter2";
    const err = await collect(
      streamModel(turns, {
        config: { baseUrl: url.toString(), model: "m" },
      }),
    ).catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.message).not.toContain("hunter2");
    expect(err.message).not.toContain("user@");
    expect(err.message).toContain(`http://127.0.0.1:${url.port}/v1`);

    const check = await checkModel({
      baseUrl: url.toString(),
      model: "m",
    });
    expect(check.ok).toBe(false);
    expect(check.ok ? "" : check.message).not.toContain("hunter2");
  });

  it("times out waiting for response headers", async () => {
    const http = await import("node:http");
    const srv = http.createServer(() => undefined);
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as import("node:net").AddressInfo).port;
    try {
      const err = await collect(
        streamModel(turns, {
          config: { baseUrl: `http://127.0.0.1:${port}/v1`, model: "m" },
          connectTimeoutMs: 100,
        }),
      ).catch((e) => e);
      expect(err.status).toBe(503);
      expect(err.message).toMatch(/did not start answering within 0.1 s/i);
    } finally {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  });
});

describe("checkModel", () => {
  it("returns ok when the model is listed", async () => {
    const s = await start(["a"]);
    expect(await checkModel(cfg(s))).toEqual({ ok: true });
  });

  it("matches a tagless id against name:latest", async () => {
    const s = await start(["a"], { models: ["llama3:latest"] });
    expect(await checkModel(cfg(s, { model: "llama3" }))).toEqual({ ok: true });
  });

  it("matches case-sensitively", async () => {
    const s = await start(["a"], { models: ["Qwen2.5-coder:7b"] });
    const r = await checkModel(cfg(s));
    expect(r).toMatchObject({ ok: false, reason: "model-missing" });
  });

  it("checkModel reports model-missing when /models lacks the model", async () => {
    const s = await start(["a"], { models: ["other:1b"] });
    const r = await checkModel(cfg(s));
    expect(r).toMatchObject({ ok: false, reason: "model-missing" });
    expect((r as { message: string }).message).toContain(
      "ollama pull qwen2.5-coder:7b",
    );
  });

  it("checkModel reports unreachable on connection refused", async () => {
    const s = await start(["a"]);
    const config = cfg(s);
    await s.close();
    expect(await checkModel(config)).toMatchObject({
      ok: false,
      reason: "unreachable",
    });
  });

  it("reports unreachable when /models returns an error", async () => {
    const s = await start(["a"], { modelsStatus: 500 });
    expect(await checkModel(cfg(s))).toMatchObject({
      ok: false,
      reason: "unreachable",
    });
  });
});

describe("streamModel idle timeout", () => {
  it("aborts with a readable 503 when no delta arrives for the idle timeout", async () => {
    const s = await start(["first"], { hang: true });
    const out: string[] = [];
    const err = await (async () => {
      for await (const d of streamModel(turns, {
        config: cfg(s),
        idleTimeoutMs: 150,
      })) {
        out.push(d);
      }
    })().catch((e) => e);
    expect(out).toEqual(["first"]);
    expect(err).toBeInstanceOf(HttpError);
    expect(err.status).toBe(503);
    expect(err.code).toBe(API_ERROR_CODES.modelUnavailable);
    expect(err.message).toMatch(/stopped sending output for 0\.15 s/i);
    await waitFor(() => s.openConnections() === 0);
    expect(s.openConnections()).toBe(0);
  });

  it("times out before the first token too (headers sent, no delta)", async () => {
    const s = await start([], { hang: true });
    const err = await collect(
      streamModel(turns, { config: cfg(s), idleTimeoutMs: 150 }),
    ).catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.message).toMatch(/stopped sending output/i);
  });

  it("does not time out while deltas keep arriving within the timeout", async () => {
    const s = await start(["a", "b", "c", "d"], { chunkDelayMs: 80 });
    const out = await collect(
      streamModel(turns, { config: cfg(s), idleTimeoutMs: 200 }),
    );
    expect(out).toEqual(["a", "b", "c", "d"]);
  });

  it.each(["reasoning", "reasoning_content"])(
    "does not time out while the model is thinking (delta.%s)",
    async (field) => {
      const thought = { choices: [{ delta: { content: "", [field]: "hm" } }] };
      const s = await start([thought, thought, thought, thought, "a"], {
        chunkDelayMs: 80,
      });
      const out = await collect(
        streamModel(turns, { config: cfg(s), idleTimeoutMs: 200 }),
      );
      // The thinking itself is never part of the reply.
      expect(out).toEqual(["a"]);
    },
  );

  it("does not count time the consumer spends between deltas", async () => {
    const s = await start(["a", "b"]);
    const out: string[] = [];
    for await (const d of streamModel(turns, {
      config: cfg(s),
      idleTimeoutMs: 100,
    })) {
      out.push(d);
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(out).toEqual(["a", "b"]);
  });

  it("reads MODEL_IDLE_TIMEOUT_MS, defaulting to 180 s", () => {
    expect(getModelIdleTimeoutMs(env({}))).toBe(180_000);
    expect(getModelIdleTimeoutMs(env({ MODEL_IDLE_TIMEOUT_MS: "5000" }))).toBe(
      5000,
    );
    expect(getModelIdleTimeoutMs(env({ MODEL_IDLE_TIMEOUT_MS: "abc" }))).toBe(
      180_000,
    );
    expect(getModelIdleTimeoutMs(env({ MODEL_IDLE_TIMEOUT_MS: "0" }))).toBe(
      180_000,
    );
  });
});

describe("streamModel response headers wait", () => {
  // Ollama sends no response headers until the model is loaded; a cold load
  // of a 7B model took 134 s on the reference laptop.
  it("waits for headers as long as the idle timeout, not a fixed 30 s", async () => {
    const http = await import("node:http");
    const srv = http.createServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "late" } }] })}\n\ndata: [DONE]\n\n`,
        );
      }, 300);
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as import("node:net").AddressInfo).port;
    try {
      const config = { baseUrl: `http://127.0.0.1:${port}/v1`, model: "m" };
      expect(
        await collect(streamModel(turns, { config, idleTimeoutMs: 2000 })),
      ).toEqual(["late"]);
      const err = await collect(
        streamModel(turns, { config, idleTimeoutMs: 100 }),
      ).catch((e) => e);
      expect(err.status).toBe(503);
      expect(err.message).toMatch(/0\.1 s/);
      expect(err.message).toMatch(/MODEL_IDLE_TIMEOUT_MS/);
    } finally {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  });
});

describe("getContextChars (MODEL_CONTEXT_CHARS)", () => {
  it("defaults to the budget sized for Ollama's 4096-token context", () => {
    expect(getContextChars(env({}))).toBe(DEFAULT_CONTEXT_CHARS);
    expect(DEFAULT_CONTEXT_CHARS).toBe(6000);
  });

  it("reads a positive integer, trimmed", () => {
    expect(getContextChars(env({ MODEL_CONTEXT_CHARS: " 16000 " }))).toBe(
      16_000,
    );
  });

  it("treats an empty value as unset without logging", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(getContextChars(env({ MODEL_CONTEXT_CHARS: "  " }))).toBe(
      DEFAULT_CONTEXT_CHARS,
    );
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("falls back to the default on invalid or out-of-range values and logs once", () => {
    resetContextCharsWarningForTests();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const value of [
      "abc",
      "12.5",
      "-5",
      "0",
      String(MIN_CONTEXT_CHARS - 1),
      String(MAX_CONTEXT_CHARS + 1),
    ]) {
      expect(getContextChars(env({ MODEL_CONTEXT_CHARS: value }))).toBe(
        DEFAULT_CONTEXT_CHARS,
      );
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("MODEL_CONTEXT_CHARS");
    expect(
      getContextChars(env({ MODEL_CONTEXT_CHARS: String(MIN_CONTEXT_CHARS) })),
    ).toBe(MIN_CONTEXT_CHARS);
    expect(
      getContextChars(env({ MODEL_CONTEXT_CHARS: String(MAX_CONTEXT_CHARS) })),
    ).toBe(MAX_CONTEXT_CHARS);
    warn.mockRestore();
  });
});

describe("getSkillsChars (SKILLS_CHARS)", () => {
  it("defaults to 1200", () => {
    expect(getSkillsChars(env({}))).toBe(DEFAULT_SKILLS_CHARS);
    expect(DEFAULT_SKILLS_CHARS).toBe(1_200);
  });

  it("reads an integer override, trimmed; 0 disables", () => {
    expect(getSkillsChars(env({ SKILLS_CHARS: " 3000 " }))).toBe(3_000);
    expect(getSkillsChars(env({ SKILLS_CHARS: "0" }))).toBe(0);
    expect(getSkillsChars(env({ SKILLS_CHARS: "20000" }))).toBe(20_000);
  });

  it("treats empty and whitespace as unset without logging", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(getSkillsChars(env({ SKILLS_CHARS: "" }))).toBe(
      DEFAULT_SKILLS_CHARS,
    );
    expect(getSkillsChars(env({ SKILLS_CHARS: "   " }))).toBe(
      DEFAULT_SKILLS_CHARS,
    );
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("falls back to the default on invalid values and logs once", () => {
    resetSkillsCharsWarningForTests();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const value of ["abc", "12.5", "-1", "20001", "1e3"]) {
      expect(getSkillsChars(env({ SKILLS_CHARS: value }))).toBe(
        DEFAULT_SKILLS_CHARS,
      );
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("SKILLS_CHARS");
    warn.mockRestore();
  });
});
