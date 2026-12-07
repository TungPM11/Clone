import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { createChat, upsertFiles } from "@/server/db/queries/hpt-store";
import { type BuildState, createBuildQueue } from "@/server/hpt/build-queue";
import { createTestUser, resetDb } from "@/test/db";
import { createChatPreviewTargets } from "../preview-url";
import { type PreviewQueue, proxyPreviewRequest } from "../proxy-preview";
import { createPreviewToken } from "../token";

const PREVIEW_HOST = "preview.test";
const APP_ORIGIN = "http://app.test";
const SECRET = "TOP-SECRET-CONTENT";
const APP_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors http://app.test";

let root: string;
let buildDir: string;
let userId: string;
let chatId: string;
let token: string;

function fakeQueue(
  state: BuildState,
  dir: string | null,
): PreviewQueue & { ensureBuilt: ReturnType<typeof vi.fn> } {
  return {
    getBuildState: () => state,
    getServedBuildDir: () => dir,
    getServedSources: () => ({ "src/App.tsx": "abc" }),
    ensureBuilt: vi.fn(async () => undefined),
  };
}

const READY: BuildState = { status: "ready", version: 1 };

function request(
  rest: string,
  init: { method?: string; host?: string; token?: string } = {},
): Request {
  const t = init.token ?? token;
  return new Request(`http://${PREVIEW_HOST}/preview/${t}${rest}`, {
    method: init.method ?? "GET",
    headers: { host: init.host ?? PREVIEW_HOST },
  });
}

async function serve(
  segments: string[],
  queue: PreviewQueue = fakeQueue(READY, buildDir),
  init: { method?: string; host?: string; token?: string } = {},
): Promise<Response> {
  const t = init.token ?? token;
  const rest = segments.length > 0 ? `/${segments.join("/")}` : "";
  return proxyPreviewRequest(request(rest, init), t, segments, { queue });
}

beforeEach(async () => {
  vi.stubEnv("PREVIEW_ORIGIN", `http://${PREVIEW_HOST}`);
  await resetDb();
  userId = await createTestUser();
  chatId = (await createChat(userId)).id;
  token = createPreviewToken({ chatId, userId, appOrigin: APP_ORIGIN });

  root = mkdtempSync(path.join(tmpdir(), "hpt-serve-test-"));
  buildDir = path.join(root, "builds", chatId, "b1");
  mkdirSync(path.join(buildDir, "assets"), { recursive: true });
  writeFileSync(
    path.join(buildDir, "index.html"),
    '<!doctype html><html><head><script type="module" src="./assets/index-abc123.js"></script></head><body><div id="root"></div></body></html>',
  );
  writeFileSync(
    path.join(buildDir, "assets", "index-abc123.js"),
    "console.log(1)",
  );
  writeFileSync(
    path.join(buildDir, "assets", "index-abc123.css"),
    "a{color:red}",
  );
  writeFileSync(path.join(buildDir, "logo.png"), Buffer.from([0x89, 0x50]));
  writeFileSync(path.join(buildDir, "data.bin"), Buffer.from([1, 2, 3]));
  // Outside the build dir: must never be reachable.
  writeFileSync(path.join(root, "secret.txt"), SECRET);
  writeFileSync(path.join(root, "builds", chatId, "secret.txt"), SECRET);
  mkdirSync(path.join(root, "outside"));
  writeFileSync(path.join(root, "outside", "secret.txt"), SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("static preview serving", () => {
  it("injects the picker and serves it under the same CSP", async () => {
    const html = await (await serve([])).text();
    expect(html).toContain('src="__hpt/picker.js"');
    expect(html).toContain(`data-app-origin="${APP_ORIGIN}"`);
    expect(html).toContain("&quot;src/App.tsx&quot;:&quot;abc&quot;");

    const res = await serve(["__hpt", "picker.js"]);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect(res.headers.get("content-security-policy")).toBe(APP_CSP);
    const denied = await serve(["__hpt", "picker.js"], undefined, {
      token: "bad",
    });
    expect(denied.status).toBe(403);
  });

  it('serves index.html for "/" and for unknown extensionless routes', async () => {
    for (const segments of [[], ["about"], ["blog", "post-1"]]) {
      const res = await serve(segments);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-store");
      const body = await res.text();
      expect(body).toContain('<div id="root"></div>');
      // Relative asset URLs resolve under the token at any route depth.
      expect(body).toContain(`<base href="/preview/${token}/">`);
    }
  });

  it("serves assets with correct content type", async () => {
    const cases: [string[], string][] = [
      [["assets", "index-abc123.js"], "text/javascript; charset=utf-8"],
      [["assets", "index-abc123.css"], "text/css; charset=utf-8"],
      [["logo.png"], "image/png"],
      [["data.bin"], "application/octet-stream"],
    ];
    for (const [segments, type] of cases) {
      const res = await serve(segments);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(type);
    }
    const js = await serve(["assets", "index-abc123.js"]);
    expect(await js.text()).toBe("console.log(1)");
    expect(js.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    // A missing file with an extension is a 404, not the SPA fallback.
    expect((await serve(["assets", "missing.js"])).status).toBe(404);
  });

  it("HEAD returns headers without a body", async () => {
    const res = await serve(["assets", "index-abc123.js"], undefined, {
      method: "HEAD",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect(res.headers.get("content-length")).toBe("14");
    expect(await res.text()).toBe("");
  });

  it("only GET and HEAD are allowed", async () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
      const res = await serve([], undefined, { method });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  it('path "..%2f..%2fetc/passwd" returns 404', async () => {
    const hostile = [
      ["..%2f..%2fetc", "passwd"],
      ["..", "..", "etc", "passwd"],
      ["..", "secret.txt"],
      ["..%2fsecret.txt"],
      ["%2e%2e", "secret.txt"],
      ["assets", "..", "..", "secret.txt"],
      ["..%5csecret.txt"],
      ["assets%5c..%5c..%5csecret.txt"],
      ["..\\secret.txt"],
      ["index.html%00.js"],
      ["index.html\u0000"],
      ["%E0%A4%A"],
      ["C:%5cWindows", "win.ini"],
      ["index.html:stream"],
      [path.join(root, "secret.txt")],
    ];
    for (const segments of hostile) {
      const res = await serve(segments);
      expect(res.status, segments.join("/")).toBe(404);
      expect(await res.text()).not.toContain(SECRET);
    }
  });

  it("never follows a symlink or junction inside the build dir", async () => {
    symlinkSync(
      path.join(root, "outside"),
      path.join(buildDir, "linked"),
      "junction",
    );
    const res = await serve(["linked", "secret.txt"]);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(SECRET);

    let fileLink = true;
    try {
      symlinkSync(
        path.join(root, "secret.txt"),
        path.join(buildDir, "leak.txt"),
        "file",
      );
    } catch {
      fileLink = false; // Windows without symlink privilege
    }
    if (fileLink) {
      const leak = await serve(["leak.txt"]);
      expect(leak.status).toBe(404);
      expect(await leak.text()).not.toContain(SECRET);
    }
  });

  it("token for another user's chat returns 403", async () => {
    const other = await createTestUser();
    const stolen = createPreviewToken({
      chatId,
      userId: other,
      appOrigin: APP_ORIGIN,
    });
    const res = await serve([], undefined, { token: stolen });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('<div id="root">');
  });

  it("an invalid token returns 403", async () => {
    const res = await serve([], undefined, { token: `${token}x` });
    expect(res.status).toBe(403);
  });

  it("is only served on the preview host, never on the app host", async () => {
    const res = await serve([], undefined, { host: "app.test" });
    expect(res.status).toBe(404);

    const viaApp = await proxy(
      new NextRequest(`${APP_ORIGIN}/preview/${token}`, {
        headers: { host: "app.test" },
      }),
    );
    expect(viaApp.status).toBe(404);
  });

  it("in dev without PREVIEW_ORIGIN the preview host (127.0.0.1) serves only /preview/, never the app", async () => {
    vi.stubEnv("PREVIEW_ORIGIN", "");
    vi.stubEnv("NODE_ENV", "development");
    try {
      const at = (pathname: string) =>
        proxy(
          new NextRequest(`http://127.0.0.1:3001${pathname}`, {
            headers: { host: "127.0.0.1:3001" },
          }),
        );
      for (const pathname of ["/", "/login", "/api/chats", "/chats/x"]) {
        expect((await at(pathname)).status, pathname).toBe(404);
      }
      const preview = await at(`/preview/${token}`);
      expect(preview.status).toBe(200);
      expect(preview.headers.get("x-middleware-next")).toBe("1");
    } finally {
      vi.stubEnv("PREVIEW_ORIGIN", `http://${PREVIEW_HOST}`);
      vi.stubEnv("NODE_ENV", "test");
    }
  });

  it("sets the security headers on files and on status pages", async () => {
    const responses = [
      await serve([]),
      await serve(["assets", "index-abc123.js"]),
      await serve([], fakeQueue({ status: "building", version: 0 }, null)),
    ];
    for (const res of responses) {
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("content-security-policy")).toContain(
        "frame-ancestors http://app.test",
      );
    }
    expect(responses[0]?.headers.get("content-security-policy")).toBe(APP_CSP);
    // Our own pages allow only their nonce'd inline script.
    expect(responses[2]?.headers.get("content-security-policy")).toMatch(
      /^default-src 'none'; script-src 'nonce-[A-Za-z0-9+/=]+'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors http:\/\/app\.test$/,
    );
  });

  it("failed first build renders an escaped log, not blank", async () => {
    const log = '<script>alert("x")</script> & <img src=x onerror=1>';
    const res = await serve(
      [],
      fakeQueue({ status: "failed", version: 0, log }, null),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const body = await res.text();
    expect(body).toMatch(/build failed/i);
    expect(body).toContain(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;img src=x onerror=1&gt;",
    );
    expect(body).not.toContain("<script>alert");
    expect(body).not.toContain("<img src=x");
  });

  it("a failed build with a previous good build keeps serving it", async () => {
    const res = await serve(
      [],
      fakeQueue({ status: "failed", version: 1, log: "boom" }, buildDir),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<div id="root"></div>');
  });

  it("while the first build runs it shows the auto-refreshing loading page", async () => {
    const queue = fakeQueue({ status: "building", version: 0 }, null);
    const res = await serve(["about"], queue);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('http-equiv="refresh"');
    expect(body).toContain("hpt-preview-loading");
    expect(queue.ensureBuilt).not.toHaveBeenCalled();
  });

  it("idle with stored files starts a build and shows the loading page", async () => {
    await upsertFiles(chatId, [{ path: "src/App.tsx", content: "x" }]);
    const queue = fakeQueue({ status: "idle", version: 0 }, null);
    const res = await serve([], queue);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('http-equiv="refresh"');
    expect(queue.ensureBuilt).toHaveBeenCalledWith(chatId);
  });

  it("idle with no files shows a nothing-to-preview page", async () => {
    const queue = fakeQueue({ status: "idle", version: 0 }, null);
    const res = await serve([], queue);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/nothing to preview yet/i);
    expect(body).not.toContain('http-equiv="refresh"');
    expect(queue.ensureBuilt).not.toHaveBeenCalled();
  });
});

describe("preview URL", () => {
  it("appends ?v=<version> so a new build changes the iframe src", async () => {
    vi.stubEnv("APP_ORIGIN", APP_ORIGIN);
    const versions = new Map([[chatId, 3]]);
    const toTarget = await createChatPreviewTargets(
      userId,
      (id) => versions.get(id) ?? 0,
    );
    const target = toTarget?.(chatId);
    expect(target?.origin).toBe(`http://${PREVIEW_HOST}`);
    expect(target?.url).toMatch(
      new RegExp(
        `^http://${PREVIEW_HOST.replace(".", "\\.")}/preview/[^/?]+\\?v=3$`,
      ),
    );
    expect(toTarget?.("00000000-0000-4000-8000-000000000000")?.url).toMatch(
      /\?v=0$/,
    );
  });
});

// Real Docker (needs `pnpm sandbox:image` first). Run with HPT_E2E=1.
describe.skipIf(!process.env.HPT_E2E)("build and serve (real docker)", () => {
  it("builds a hello app through the queue and serves it on the preview route", async () => {
    await upsertFiles(chatId, [
      {
        path: "src/App.tsx",
        content:
          "export default function App() { return <h1>Hello from HPT</h1>; }\n",
      },
    ]);
    const queue = createBuildQueue({ buildsDir: path.join(root, "e2e") });
    await queue.ensureBuilt(chatId);
    expect(queue.getBuildState(chatId)).toEqual({
      status: "ready",
      version: 1,
    });

    const index = await serve([], queue);
    expect(index.status).toBe(200);
    const html = await index.text();
    const script = /src="\.\/(assets\/[^"]+\.js)"/.exec(html)?.[1];
    expect(script).toBeDefined();

    const js = await serve((script ?? "").split("/"), queue);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect(await js.text()).toContain("Hello from HPT");
  }, 120_000);
});
