import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectorRejectedError,
  ConnectorUnavailableError,
  sanitizeLogin,
  validateConnectorToken,
} from "@/server/plugins/connectors";

const TOKEN = "ghp_TopSecretTokenValueQzWx";

type FetchArgs = [string | URL | Request, RequestInit | undefined];

function stub(response: () => Response | Promise<Response>) {
  const calls: FetchArgs[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push([url, init]);
    return response();
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

async function errorOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a rejection");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("validateConnectorToken", () => {
  it("github calls the fixed host with bearer auth, no redirects and a timeout", async () => {
    const { fn, calls } = stub(json(200, { login: "octocat" }));
    expect(await validateConnectorToken("github", TOKEN, fn)).toEqual({
      login: "octocat",
    });
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] ?? [];
    expect(String(url)).toBe("https://api.github.com/user");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("user-agent")).toBe("hpt");
    expect(init?.method ?? "GET").toBe("GET");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("figma uses the figma host and the X-Figma-Token header", async () => {
    const { fn, calls } = stub(json(200, { id: "42", handle: "Designer" }));
    expect(await validateConnectorToken("figma", TOKEN, fn)).toEqual({
      login: "Designer",
    });
    const [url, init] = calls[0] ?? [];
    expect(String(url)).toBe("https://api.figma.com/v1/me");
    const headers = new Headers(init?.headers);
    expect(headers.get("x-figma-token")).toBe(TOKEN);
    expect(headers.get("authorization")).toBeNull();
    expect(init?.redirect).toBe("error");
  });

  it("figma falls back to the id when there is no handle", async () => {
    const { fn } = stub(json(200, { id: "42" }));
    expect(await validateConnectorToken("figma", TOKEN, fn)).toEqual({
      login: "42",
    });
  });

  it("401 and 403 -> ConnectorRejectedError without the token or upstream body", async () => {
    for (const status of [401, 403]) {
      const { fn } = stub(json(status, { message: `nope ${TOKEN}` }));
      const error = await errorOf(validateConnectorToken("github", TOKEN, fn));
      expect(error).toBeInstanceOf(ConnectorRejectedError);
      expect(error.message).toBe("GitHub rejected that token");
      expect(error.message).not.toContain(TOKEN);
    }
    const { fn } = stub(json(403, {}));
    expect(
      (await errorOf(validateConnectorToken("figma", TOKEN, fn))).message,
    ).toBe("Figma rejected that token");
  });

  it("other statuses -> ConnectorUnavailableError, upstream body never echoed", async () => {
    for (const status of [302, 404, 429, 500, 503]) {
      const { fn } = stub(
        () => new Response(`upstream detail ${TOKEN}`, { status }),
      );
      const error = await errorOf(validateConnectorToken("github", TOKEN, fn));
      expect(error, String(status)).toBeInstanceOf(ConnectorUnavailableError);
      expect(error.message).toBe("Could not reach GitHub");
      expect(error.message).not.toContain("upstream");
      expect(JSON.stringify(error)).not.toContain(TOKEN);
    }
  });

  it("network errors and redirects -> ConnectorUnavailableError without the cause", async () => {
    const fn = vi.fn(async () => {
      throw new TypeError(
        `fetch failed: redirect mode is set to error ${TOKEN}`,
      );
    }) as unknown as typeof fetch;
    const error = await errorOf(validateConnectorToken("figma", TOKEN, fn));
    expect(error).toBeInstanceOf(ConnectorUnavailableError);
    expect(error.message).toBe("Could not reach Figma");
    expect(error.cause).toBeUndefined();
    expect(error.message).not.toContain(TOKEN);
  });

  it("times out after 10 s", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation(() =>
        AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
      );
    const fn = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      return new Response("{}");
    }) as unknown as typeof fetch;
    const error = await errorOf(validateConnectorToken("github", TOKEN, fn));
    expect(timeout).toHaveBeenCalledWith(10_000);
    expect(error).toBeInstanceOf(ConnectorUnavailableError);
    expect(error.message).toBe("Could not reach GitHub (timed out after 10 s)");
  });

  it("caps the response body at 64 KB", async () => {
    const big = JSON.stringify({ login: "octocat", pad: "x".repeat(70_000) });
    const { fn } = stub(() => new Response(big, { status: 200 }));
    expect(
      await errorOf(validateConnectorToken("github", TOKEN, fn)),
    ).toBeInstanceOf(ConnectorUnavailableError);

    // A body that never ends is cut at the cap rather than read forever.
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(16_384).fill(32));
      },
    });
    const { fn: endlessFn } = stub(() => new Response(endless));
    expect(
      await errorOf(validateConnectorToken("github", TOKEN, endlessFn)),
    ).toBeInstanceOf(ConnectorUnavailableError);
    expect(pulled).toBeLessThan(10);
  });

  it("invalid JSON or a missing login -> ConnectorUnavailableError", async () => {
    for (const make of [
      () => new Response("not json", { status: 200 }),
      json(200, {}),
      json(200, { login: 42 }),
      json(200, { login: "\u0000\u0001  " }),
      json(200, []),
    ]) {
      const { fn } = stub(make);
      expect(
        await errorOf(validateConnectorToken("github", TOKEN, fn)),
      ).toBeInstanceOf(ConnectorUnavailableError);
    }
  });

  it("the stored login is sanitized", async () => {
    const { fn } = stub(
      json(200, { login: `  evil\u0000\u001b[31m‮${"n".repeat(100)}\n` }),
    );
    const { login } = await validateConnectorToken("github", TOKEN, fn);
    expect(login).toBe(`evil[31m${"n".repeat(72)}`);
    expect(login.length).toBe(80);
    expect(sanitizeLogin("  octo\tcat  ")).toBe("octocat");
  });
});
