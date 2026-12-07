import "server-only";

import { randomBytes } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { getChat, listFiles } from "@/server/db/queries/hpt-store";
import {
  type BuildQueue,
  ensureBuilt,
  getBuildState,
  getServedBuildDir,
  getServedSources,
} from "@/server/hpt/build-queue";
import { isPreviewHost, PREVIEW_PATH_PREFIX } from "./origins";
import { type PreviewTokenPayload, verifyPreviewToken } from "./token";

/**
 * Serves a chat's last good static build (produced by the sandbox) on the
 * separate preview origin. Generated code is model-authored JavaScript: it is
 * only ever served on the preview host, under a CSP that blocks network
 * access, from files resolved strictly inside the build directory.
 */

export type PreviewQueue = Pick<
  BuildQueue,
  "getBuildState" | "getServedBuildDir" | "getServedSources" | "ensureBuilt"
>;

const defaultQueue: PreviewQueue = {
  getBuildState,
  getServedBuildDir,
  getServedSources,
  ensureBuilt,
};

const MAX_LOG_PAGE_CHARS = 8_000;
/** Reserved path of the visual editor's script (build paths cannot clash). */
const PICKER_PATH = "__hpt/picker.js";
const LOADING_MESSAGE = "hpt-preview-loading";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".wasm": "application/wasm",
};

/** Same alphabet the sandbox extractor writes; anything else cannot exist. */
const SAFE_SEGMENT = /^[A-Za-z0-9_.@~+-]+$/;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Headers shared by every response on the preview origin. */
function baseHeaders(): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  };
}

/**
 * CSP for the generated app: its own scripts, styles, images and fonts only;
 * no network (`connect-src 'none'`), only framed by the app origin.
 */
function securityHeaders(payload: PreviewTokenPayload): Record<string, string> {
  return {
    ...baseHeaders(),
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
      `frame-ancestors ${payload.appOrigin}`,
    ].join("; "),
  };
}

/** CSP for HPT's own status pages: nothing but their nonce'd script. */
function pageHeaders(payload: PreviewTokenPayload): {
  nonce: string;
  headers: Record<string, string>;
} {
  const nonce = randomBytes(16).toString("base64");
  return {
    nonce,
    headers: {
      ...baseHeaders(),
      "Content-Security-Policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        "style-src 'unsafe-inline'",
        "base-uri 'none'",
        "form-action 'none'",
        `frame-ancestors ${payload.appOrigin}`,
      ].join("; "),
    },
  };
}

function htmlPage(body: string, init: ResponseInit, head = ""): Response {
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}<style>html,body{height:100%;margin:0}body{display:flex;flex-direction:column;align-items:center;justify-content:center;font:13px system-ui,sans-serif;color:#737373;background:#fafafa}pre{box-sizing:border-box;max-width:100%;max-height:70vh;overflow:auto;margin:12px;padding:12px;border-radius:6px;background:#f0f0f0;color:#333;font:12px ui-monospace,monospace;white-space:pre-wrap;word-break:break-word}@media (prefers-color-scheme:dark){body{background:#0a0a0a;color:#a3a3a3}pre{background:#171717;color:#d4d4d4}}</style></head><body>${body}</body></html>`,
    {
      ...init,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        ...baseHeaders(),
        ...init.headers,
      },
    },
  );
}

/** Shown while the first build runs; reloads itself until the build is up. */
function loadingPage(payload: PreviewTokenPayload): Response {
  const { nonce, headers } = pageHeaders(payload);
  const origin = JSON.stringify(payload.appOrigin).replaceAll("<", "\\u003c");
  const notify = `<script nonce="${nonce}">const n=()=>parent.postMessage({type:"${LOADING_MESSAGE}"},${origin});n();setInterval(n,500)</script>`;
  return htmlPage(
    "Building preview…",
    { headers },
    `<meta http-equiv="refresh" content="2">${notify}`,
  );
}

function failedPage(payload: PreviewTokenPayload, log: string): Response {
  const text =
    log.length > MAX_LOG_PAGE_CHARS
      ? `…${log.slice(log.length - MAX_LOG_PAGE_CHARS)}`
      : log;
  return htmlPage(
    `<p>The build failed. Ask for a fix in the chat.</p><pre>${escapeHtml(text || "No build output.")}</pre>`,
    { headers: pageHeaders(payload).headers },
  );
}

function nothingPage(payload: PreviewTokenPayload): Response {
  return htmlPage("Nothing to preview yet. Describe an app in the chat.", {
    headers: pageHeaders(payload).headers,
  });
}

const notFound = (payload?: PreviewTokenPayload) =>
  new Response("Not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      ...(payload ? securityHeaders(payload) : baseHeaders()),
    },
  });

/**
 * Turns the route's path segments into safe relative segments, or null.
 * Each segment is percent-decoded once; after that only the characters the
 * sandbox extractor can write are allowed (no `/`, `\`, NUL, `:` or `%`),
 * and `.`/`..` are rejected.
 */
function safeSegments(segments: string[]): string[] | null {
  const out: string[] = [];
  for (const [index, raw] of segments.entries()) {
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (segment === "" && index === segments.length - 1) {
      continue; // trailing slash
    }
    if (
      segment === "." ||
      segment === ".." ||
      segment.length > 255 ||
      !SAFE_SEGMENT.test(segment)
    ) {
      return null;
    }
    out.push(segment);
  }
  return out;
}

/**
 * Resolves segments to a regular file strictly inside `root`. Every path
 * component is `lstat`ed: symlinks and junctions are never followed.
 */
async function resolveFile(
  root: string,
  segments: string[],
): Promise<string | null> {
  if (segments.length === 0) {
    return null;
  }
  const base = path.resolve(root);
  const target = path.resolve(base, ...segments);
  const relative = path.relative(base, target);
  if (
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    return null;
  }
  let current = base;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    try {
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) {
        return null;
      }
      const last = index === segments.length - 1;
      if (last ? !stat.isFile() : !stat.isDirectory()) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return current;
}

/**
 * Makes the build's relative asset URLs resolve under the token, and loads
 * the visual editor's picker (idle until the app turns editing on).
 */
function withBase(
  html: string,
  basePath: string,
  payload: PreviewTokenPayload,
  sources: Record<string, string>,
): string {
  const tag = `<base href="${escapeHtml(`${basePath}/`)}"><script src="${PICKER_PATH}" data-app-origin="${escapeHtml(payload.appOrigin)}" data-hashes="${escapeHtml(JSON.stringify(sources))}" defer></script>`;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (!head) {
    return `${tag}${html}`;
  }
  const end = head.index + head[0].length;
  return `${html.slice(0, end)}${tag}${html.slice(end)}`;
}

function cacheControlFor(segments: string[], isIndex: boolean): string {
  if (isIndex) {
    return "no-store";
  }
  // Vite's content-hashed output.
  if (segments[0] === "assets") {
    return "public, max-age=31536000, immutable";
  }
  return "no-cache";
}

async function serveFile(
  request: Request,
  payload: PreviewTokenPayload,
  buildDir: string,
  segments: string[],
  basePath: string,
  sources: Record<string, string>,
): Promise<Response> {
  const safe = safeSegments(segments);
  if (!safe) {
    return notFound(payload);
  }
  let file = await resolveFile(buildDir, safe);
  let served = safe;
  if (!(file || (safe.at(-1) ?? "").includes("."))) {
    served = ["index.html"]; // SPA fallback for extensionless routes
    file = await resolveFile(buildDir, served);
  }
  if (!file) {
    return notFound(payload);
  }

  const ext = path.extname(file).toLowerCase();
  let body: Buffer;
  try {
    body = await readFile(file);
  } catch {
    return notFound(payload); // e.g. pruned between resolve and read
  }
  if (ext === ".html") {
    body = Buffer.from(
      withBase(body.toString("utf8"), basePath, payload, sources),
      "utf8",
    );
  }

  const isIndex = served.length === 1 && served[0] === "index.html";
  return new Response(request.method === "HEAD" ? null : new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": CONTENT_TYPES[ext] ?? "application/octet-stream",
      "Content-Length": String(body.length),
      "Cache-Control": cacheControlFor(served, isIndex),
      ...securityHeaders(payload),
    },
  });
}

async function servePicker(payload: PreviewTokenPayload): Promise<Response> {
  // shortcut: read from the repo, assumes the server runs from its root.
  const script = await readFile(
    path.join(process.cwd(), "src/server/preview/picker.js"),
    "utf8",
  );
  return new Response(script, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      ...securityHeaders(payload),
    },
  });
}

/** true = owner, false = someone else's chat, null = no such chat. */
async function ownsChat(payload: PreviewTokenPayload): Promise<boolean | null> {
  try {
    const chat = await getChat(payload.chatId);
    return chat ? chat.user_id === payload.userId : null;
  } catch {
    return null; // e.g. not a uuid (an old v0 chat id)
  }
}

async function hasFiles(chatId: string): Promise<boolean> {
  try {
    return (await listFiles(chatId)).files.length > 0;
  } catch (error) {
    console.error("Preview: could not list files:", error);
    return false;
  }
}

export async function proxyPreviewRequest(
  request: Request,
  token: string,
  segments: string[],
  deps: { queue?: PreviewQueue } = {},
): Promise<Response> {
  const queue = deps.queue ?? defaultQueue;

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD", ...baseHeaders() },
    });
  }
  // Defense in depth (the proxy middleware checks this too): generated code
  // must never be served from the app origin.
  if (!isPreviewHost(request.headers.get("host"))) {
    return notFound();
  }

  const payload = verifyPreviewToken(token);
  if (!payload) {
    return htmlPage(
      "This preview link expired. Reload the chat to get a new one.",
      { status: 403 },
    );
  }

  const owner = await ownsChat(payload);
  if (owner === null) {
    return htmlPage("This preview no longer exists.", {
      status: 404,
      headers: pageHeaders(payload).headers,
    });
  }
  if (!owner) {
    return htmlPage("You don't have access to this preview.", {
      status: 403,
      headers: pageHeaders(payload).headers,
    });
  }

  const { chatId } = payload;
  if (segments.join("/") === PICKER_PATH) {
    return servePicker(payload);
  }
  const buildDir = queue.getServedBuildDir(chatId);
  if (buildDir) {
    const basePath = `${PREVIEW_PATH_PREFIX}/${token}`;
    return serveFile(
      request,
      payload,
      buildDir,
      segments,
      basePath,
      queue.getServedSources(chatId) ?? {},
    );
  }

  const state = queue.getBuildState(chatId);
  if (state.status === "building") {
    return loadingPage(payload);
  }
  if (state.status === "failed") {
    return failedPage(payload, state.log ?? "");
  }
  // Idle: nothing built in this process yet (new chat or server restart).
  if (!(await hasFiles(chatId))) {
    return nothingPage(payload);
  }
  queue.ensureBuilt(chatId).catch((error: unknown) => {
    console.error("Preview: ensureBuilt failed:", error);
  });
  return loadingPage(payload);
}
