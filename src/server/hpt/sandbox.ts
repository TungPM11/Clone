import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { sanitizeFilePath } from "./file-block-parser";
import { MAX_FILE_BYTES, MAX_FILES, MAX_PATH_LENGTH } from "./limits";

/**
 * Network-less build sandbox.
 *
 * Each build is an ephemeral container from the template image: the model's
 * files are copied in as a tar (`docker cp -`), the image's default command
 * runs `vite build` offline, and `/app/dist` is copied back out as a tar and
 * written to `.hpt-data/builds/<chatId>/<buildId>/`. HPT serves that static
 * output itself; the container never listens on a port and has no network.
 * One build at a time is enforced by the caller (build queue), not here.
 */

export const SANDBOX_IMAGE = "hpt-sandbox:1";
export const SANDBOX_LABEL = "hpt-sandbox=1";
const DEFAULT_TIMEOUT_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 30_000;
const MAX_LOG_CHARS = 20_000;
// Caps on what we accept back from the container.
const MAX_DIST_BYTES = 64 * 1024 * 1024;
const MAX_DIST_ENTRIES = 5_000;
const MAX_STDERR_BYTES = 1024 * 1024;

/** Container flags (Global Constraints). `--memory-swap` = memory: no swap. */
const CONTAINER_FLAGS = [
  "--network",
  "none",
  "--memory",
  "512m",
  "--memory-swap",
  "512m",
  "--cpus",
  "1",
  "--pids-limit",
  "256",
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
] as const;

export type DockerRunner = (
  args: string[],
  opts?: { input?: Buffer; signal?: AbortSignal },
) => Promise<{ code: number; stdout: Buffer; stderr: Buffer }>;

export type BuildResult =
  | { ok: true; outDir: string }
  | { ok: false; log: string };

export type ProjectFile = { path: string; content: string };

const ignore = () => undefined;

/** Runs the `docker` CLI directly (no shell, so no quoting or path mangling). */
export const defaultDockerRunner: DockerRunner = (args, opts) =>
  new Promise((resolve, reject) => {
    const child = spawn("docker", args, {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      signal: opts?.signal,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let overflow = false;
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_DIST_BYTES + 1024 * 1024) {
        overflow = true;
        child.kill();
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrBytes < MAX_STDERR_BYTES) {
        stderr.push(chunk);
      }
      stderrBytes += chunk.length;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (overflow) {
        reject(new Error(`docker ${args[0]} produced too much output`));
        return;
      }
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
      });
    });
    // EPIPE when docker exits before reading stdin surfaces via `close`.
    child.stdin.on("error", ignore);
    child.stdin.end(opts?.input);
  });

// ---------------------------------------------------------------------------
// Path validation (last line of defense before files enter the container)
// ---------------------------------------------------------------------------

/** Top-level directories the model may write; everything else is template. */
const ALLOWED_ROOTS = new Set(["src", "public"]);
/**
 * Template files inside the allowed roots (compared lower-case). The entry
 * and stylesheet use names models do not pick, so a model's own
 * `src/main.tsx` / `src/index.css` are ordinary (unused unless imported).
 */
const PROTECTED_FILES = new Set([
  "src/hpt-entry.tsx",
  "src/hpt-tailwind.css",
  "public/index.html",
]);
const SEGMENT = /^[A-Za-z0-9_.@-]+$/;
const FORBIDDEN_SEGMENTS = new Set(["node_modules", ".git"]);
/** Windows device names: build output (incl. public/) lands on the host. */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const TAR_NAME_MAX = 100;
const TAR_PREFIX_MAX = 155;

function segmentError(segment: string): string | null {
  if (segment === "" || segment === "." || segment === "..") {
    return "empty, '.' or '..' path segment";
  }
  if (!SEGMENT.test(segment)) {
    return "path segments may only use letters, digits and _ . @ -";
  }
  if (FORBIDDEN_SEGMENTS.has(segment.toLowerCase())) {
    return `'${segment}' is not allowed in a path`;
  }
  if (WINDOWS_RESERVED.test(segment) || segment.endsWith(".")) {
    return `'${segment}' is not a portable file name`;
  }
  return null;
}

function pathError(p: string): string | null {
  if (typeof p !== "string") {
    return "path is not a string";
  }
  if (p.length === 0 || p.length > MAX_PATH_LENGTH) {
    return `path must be 1-${MAX_PATH_LENGTH} characters`;
  }
  // Must already be canonical: the parser's sanitizer would not change it.
  if (sanitizeFilePath(p) !== p) {
    return "path is not a safe, normalized relative path";
  }
  const segments = p.split("/");
  for (const segment of segments) {
    const error = segmentError(segment);
    if (error) {
      return error;
    }
  }
  const root = segments[0] ?? "";
  if (!ALLOWED_ROOTS.has(root) || segments.length < 2) {
    return "files must live under src/ or public/";
  }
  if (PROTECTED_FILES.has(p.toLowerCase())) {
    return "this file belongs to the sandbox template";
  }
  // createTar writes a header for the file and for every parent `dir/`.
  const headers = [p, ...parentDirs(p).map((d) => `${d}/`)];
  if (headers.some((h) => splitUstarName(h) === null)) {
    return "path does not fit a tar header (directory or file name too long)";
  }
  return null;
}

/**
 * Checks every rule a model-supplied file must satisfy before it is tarred
 * into the sandbox. Allowlist: canonical relative paths under `src/` or
 * `public/` (segments `[A-Za-z0-9_.@-]+`), minus template files.
 */
export function validateProjectFiles(
  files: readonly ProjectFile[],
): { ok: true } | { ok: false; error: string } {
  if (files.length > MAX_FILES) {
    return {
      ok: false,
      error: `Too many files: ${files.length} (max ${MAX_FILES}).`,
    };
  }
  const seen = new Set<string>();
  for (const file of files) {
    const error = fileError(file, seen);
    if (error) {
      return { ok: false, error };
    }
    seen.add(file.path.toLowerCase());
  }
  const conflict = [...seen].find((key) =>
    parentDirs(key).some((d) => seen.has(d)),
  );
  if (conflict) {
    return {
      ok: false,
      error: `File path ${JSON.stringify(conflict)} is inside a path that is also a file.`,
    };
  }
  return { ok: true };
}

function fileError(file: ProjectFile, seen: Set<string>): string | null {
  const shown = JSON.stringify(String(file.path).slice(0, 250));
  const error = pathError(file.path);
  if (error) {
    return `Invalid file path ${shown}: ${error}.`;
  }
  if (typeof file.content !== "string") {
    return `File ${shown} has no text content.`;
  }
  const bytes = Buffer.byteLength(file.content, "utf8");
  if (bytes > MAX_FILE_BYTES) {
    return `File ${shown} is too large: ${bytes} bytes (max ${MAX_FILE_BYTES}).`;
  }
  // Case-insensitive: the output is written to a (Windows) host filesystem.
  if (seen.has(file.path.toLowerCase())) {
    return `Duplicate file path ${shown}.`;
  }
  return null;
}

/** `a/b/c` -> [`a`, `a/b`] */
function parentDirs(p: string): string[] {
  const parts = p.split("/");
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

// ---------------------------------------------------------------------------
// Minimal ustar writer / reader
// ---------------------------------------------------------------------------

const BLOCK = 512;
const TAR_UID = 1000; // `node` user in the sandbox image
const TAR_MTIME = 1_700_000_000; // fixed: deterministic archives

function splitUstarName(p: string): { name: string; prefix: string } | null {
  if (Buffer.byteLength(p) <= TAR_NAME_MAX) {
    return { name: p, prefix: "" };
  }
  for (let i = p.indexOf("/"); i !== -1; i = p.indexOf("/", i + 1)) {
    const prefix = p.slice(0, i);
    const name = p.slice(i + 1);
    if (
      Buffer.byteLength(prefix) <= TAR_PREFIX_MAX &&
      Buffer.byteLength(name) <= TAR_NAME_MAX &&
      name !== ""
    ) {
      return { name, prefix };
    }
  }
  return null;
}

function octal(value: number, width: number): string {
  return `${value.toString(8).padStart(width - 1, "0")}\0`;
}

function header(p: string, type: "0" | "5", size: number): Buffer {
  const split = splitUstarName(p);
  if (!split) {
    throw new Error(`tar: path too long: ${p}`);
  }
  const h = Buffer.alloc(BLOCK);
  h.write(split.name, 0, "utf8");
  h.write(octal(type === "5" ? 0o755 : 0o644, 8), 100);
  h.write(octal(TAR_UID, 8), 108);
  h.write(octal(TAR_UID, 8), 116);
  h.write(octal(size, 12), 124);
  h.write(octal(TAR_MTIME, 12), 136);
  h.write(type, 156);
  h.write("ustar\0", 257);
  h.write("00", 263);
  h.write("node", 265);
  h.write("node", 297);
  h.write(split.prefix, 345, "utf8");
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of h) {
    sum += byte;
  }
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return h;
}

/**
 * Builds a tar of regular files only (mode 0644, uid/gid 1000, no links,
 * no PAX records). Parent directories get explicit entries (mode 0755).
 */
export function createTar(
  entries: readonly { path: string; content: Buffer }[],
): Buffer {
  const parts: Buffer[] = [];
  const dirs = new Set<string>();
  for (const entry of entries) {
    for (const dir of parentDirs(entry.path)) {
      if (!dirs.has(dir)) {
        dirs.add(dir);
        parts.push(header(`${dir}/`, "5", 0));
      }
    }
    parts.push(header(entry.path, "0", entry.content.length));
    parts.push(entry.content);
    const pad = (BLOCK - (entry.content.length % BLOCK)) % BLOCK;
    parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

export type TarEntry = {
  path: string;
  type: "file" | "dir" | "other";
  content: Buffer;
};

function cString(buf: Buffer): string {
  const end = buf.indexOf(0);
  return buf.subarray(0, end === -1 ? buf.length : end).toString("utf8");
}

function parseOctal(buf: Buffer): number {
  if ((buf[0] ?? 0) & 0x80) {
    throw new Error("tar: base-256 sizes are not supported");
  }
  const text = cString(buf).trim();
  if (text === "") {
    return 0;
  }
  if (!/^[0-7]+$/.test(text)) {
    throw new Error(`tar: bad number ${JSON.stringify(text)}`);
  }
  return Number.parseInt(text, 8);
}

function paxPath(body: Buffer): string | undefined {
  let found: string | undefined;
  let offset = 0;
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    if (space === -1) {
      break;
    }
    const len = Number.parseInt(body.subarray(offset, space).toString(), 10);
    if (!Number.isFinite(len) || len <= 0) {
      break;
    }
    const record = body.subarray(space + 1, offset + len - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (record.slice(0, eq) === "path") {
      found = record.slice(eq + 1);
    }
    offset += len;
  }
  return found;
}

/**
 * Parses a tar stream (ustar, with PAX `path` and GNU long-name support).
 * Links, devices and other special entries are returned as `other`.
 */
function verifyChecksum(h: Buffer) {
  const stored = parseOctal(h.subarray(148, 156));
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) {
    sum += i >= 148 && i < 156 ? 0x20 : (h[i] ?? 0);
  }
  if (sum !== stored) {
    throw new Error("tar: header checksum mismatch");
  }
}

function entryKind(type: string): TarEntry["type"] {
  if (type === "0" || type === "\0") {
    return "file";
  }
  return type === "5" ? "dir" : "other";
}

/**
 * Parses a tar stream (ustar, with PAX `path` and GNU long-name support).
 * Links, devices and other special entries are returned as `other`.
 */
export function parseTar(buf: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let nextPath: string | undefined;
  while (offset + BLOCK <= buf.length) {
    const h = buf.subarray(offset, offset + BLOCK);
    if (h.every((byte) => byte === 0)) {
      break;
    }
    verifyChecksum(h);
    const size = parseOctal(h.subarray(124, 136));
    const type = String.fromCharCode(h[156] ?? 0);
    const start = offset + BLOCK;
    if (start + size > buf.length) {
      throw new Error("tar: truncated entry");
    }
    const body = buf.subarray(start, start + size);
    offset = start + Math.ceil(size / BLOCK) * BLOCK;

    if (type === "x" || type === "L") {
      // Extended name for the next entry (PAX record or GNU long name).
      nextPath = (type === "x" ? paxPath(body) : cString(body)) ?? nextPath;
    } else if (type !== "g") {
      entries.push(toEntry(h, type, body, nextPath));
      nextPath = undefined;
    }
  }
  return entries;
}

function toEntry(
  h: Buffer,
  type: string,
  body: Buffer,
  longPath: string | undefined,
): TarEntry {
  const prefix = cString(h.subarray(345, 500));
  const name = cString(h.subarray(0, 100));
  const kind = entryKind(type);
  return {
    path: longPath ?? (prefix ? `${prefix}/${name}` : name),
    type: kind,
    content: kind === "file" ? Buffer.from(body) : Buffer.alloc(0),
  };
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function defaultBuildsDir(): string {
  return path.resolve(".hpt-data", "builds");
}

class BuildFailure extends Error {}

function tail(text: string): string {
  return text.length > MAX_LOG_CHARS
    ? `...\n${text.slice(text.length - MAX_LOG_CHARS)}`
    : text;
}

const output = (res: { stdout: Buffer; stderr: Buffer }) =>
  `${res.stdout.toString("utf8")}${res.stderr.toString("utf8")}`.trim();

type Step = (
  args: string[],
  input?: Buffer,
) => Promise<{ code: number; stdout: Buffer; stderr: Buffer }>;

/**
 * Builds the project in a fresh, network-less container and returns the
 * directory with the static output, or the build log on failure.
 */
export async function buildProject(
  chatId: string,
  files: readonly ProjectFile[],
  deps: {
    run?: DockerRunner;
    timeoutMs?: number;
    /** Root for build output; default `.hpt-data/builds`. */
    buildsDir?: string;
  } = {},
): Promise<BuildResult> {
  const run = deps.run ?? defaultDockerRunner;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const buildsDir = deps.buildsDir ?? defaultBuildsDir();

  if (typeof chatId !== "string" || !SAFE_ID.test(chatId)) {
    return { ok: false, log: "Build aborted: invalid chat id." };
  }
  const valid = validateProjectFiles(files);
  if (!valid.ok) {
    return { ok: false, log: `Build aborted: ${valid.error}` };
  }
  const tar = packageFiles(files);
  if (typeof tar === "string") {
    return { ok: false, log: tail(tar) };
  }

  const buildId = `${Date.now()}-${randomBytes(4).toString("hex")}`;
  const name = `hpt-build-${chatId}-${buildId}`;
  const chatDir = path.join(buildsDir, chatId);
  const outDir = path.join(chatDir, buildId);
  const stagingDir = path.join(chatDir, `.staging-${buildId}`);

  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("timeout"));
    }, timeoutMs);
  });
  timedOut.catch(ignore);
  // Every docker step shares one deadline; a runner that ignores the signal
  // still cannot hold the build past it.
  const step: Step = (args, input) =>
    Promise.race([run(args, { input, signal: controller.signal }), timedOut]);

  try {
    const dist = await runContainer(step, name, chatId, tar);
    await extractDist(dist, stagingDir);
    await rename(stagingDir, outDir);
    return { ok: true, outDir };
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(ignore);
    await rmdir(chatDir).catch(ignore); // only succeeds when empty
    if (controller.signal.aborted) {
      // The runner may reject with its own abort error before the race does.
      return { ok: false, log: `Build timed out after ${timeoutMs / 1000}s.` };
    }
    if (error instanceof BuildFailure) {
      return { ok: false, log: tail(error.message) };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, log: tail(`Sandbox error: ${message}`) };
  } finally {
    clearTimeout(timer);
    // Always, also after a failed or timed-out create: it may have left a
    // container behind. `rm -f` of a name that does not exist is harmless.
    await removeContainer(run, name);
  }
}

/** The input tar, or an error log. Never throws, never calls docker. */
function packageFiles(files: readonly ProjectFile[]): Buffer | string {
  try {
    return createTar(
      files.map((f) => ({
        path: f.path,
        content: Buffer.from(f.content, "utf8"),
      })),
    );
  } catch (error) {
    // Validation should make this unreachable.
    const message = error instanceof Error ? error.message : String(error);
    return `Build aborted: could not package the files (${message}).`;
  }
}

/** create -> cp files in -> start -a -> cp dist out. Returns the dist tar. */
async function runContainer(
  step: Step,
  name: string,
  chatId: string,
  tar: Buffer,
): Promise<Buffer> {
  const create = await step([
    "create",
    "--name",
    name,
    "--label",
    SANDBOX_LABEL,
    "--label",
    `hpt-chat=${chatId}`,
    // Never fetch an image from a registry: only the locally built template.
    "--pull",
    "never",
    ...CONTAINER_FLAGS,
    SANDBOX_IMAGE,
  ]);
  if (create.code !== 0) {
    throw new BuildFailure(`Could not create the sandbox:\n${output(create)}`);
  }

  const copyIn = await step(["cp", "-", `${name}:/app`], tar);
  if (copyIn.code !== 0) {
    throw new BuildFailure(
      `Could not copy files into the sandbox:\n${output(copyIn)}`,
    );
  }

  const start = await step(["start", "-a", name]);
  if (start.code !== 0) {
    const oom =
      start.code === 137
        ? "\nThe build was killed (exit 137), most likely out of memory."
        : "";
    throw new BuildFailure(
      `${output(start)}${oom}\nBuild failed (exit code ${start.code}).`.trim(),
    );
  }

  const copyOut = await step(["cp", `${name}:/app/dist`, "-"]);
  if (copyOut.code !== 0) {
    throw new BuildFailure(
      `Could not copy the build output:\n${output(copyOut)}`,
    );
  }
  return copyOut.stdout;
}

async function removeContainer(run: DockerRunner, name: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLEANUP_TIMEOUT_MS);
  try {
    const res = await run(["rm", "-f", name], { signal: controller.signal });
    if (res.code !== 0) {
      console.warn(
        `sandbox: docker rm -f ${name} failed: ${res.stderr.toString("utf8").trim()}`,
      );
    }
  } catch (error) {
    console.warn(`sandbox: docker rm -f ${name} failed:`, error);
  } finally {
    clearTimeout(timer);
  }
}

/** Output names we write to the host (Vite assets + validated public/). */
const OUTPUT_SEGMENT = /^[A-Za-z0-9_.@~+-]+$/;

/** Maps a `dist/...` tar entry to a safe relative path, or null to skip it. */
function outputPath(entry: TarEntry): string | null {
  if (entry.type !== "file" || !entry.path.startsWith("dist/")) {
    return null; // never materialize links, devices or stray entries
  }
  const rel = entry.path.slice("dist/".length);
  const ok =
    rel.length > 0 &&
    rel.length <= 1024 &&
    rel
      .split("/")
      .every(
        (s) =>
          OUTPUT_SEGMENT.test(s) &&
          s !== ".." &&
          !s.endsWith(".") &&
          !WINDOWS_RESERVED.test(s),
      );
  return ok ? rel : null;
}

/** Writes the regular files under `dist/` of a docker-cp tar to `dir`. */
async function extractDist(tar: Buffer, dir: string) {
  const entries = parseTar(tar);
  if (entries.length > MAX_DIST_ENTRIES) {
    throw new BuildFailure("Build output has too many files.");
  }
  const files = entries.flatMap((entry) => {
    const rel = outputPath(entry);
    return rel === null ? [] : [{ rel, content: entry.content }];
  });
  const total = files.reduce((sum, f) => sum + f.content.length, 0);
  if (total > MAX_DIST_BYTES) {
    throw new BuildFailure("Build output is too large.");
  }
  if (!files.some((f) => f.rel === "index.html")) {
    throw new BuildFailure("Build output has no index.html.");
  }
  const root = path.resolve(dir);
  await mkdir(root, { recursive: true });
  for (const { rel, content } of files) {
    const target = path.resolve(root, ...rel.split("/"));
    if (!target.startsWith(root + path.sep)) {
      continue;
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, { flag: "wx" });
  }
}
