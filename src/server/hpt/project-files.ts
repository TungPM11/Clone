import { sanitizeFilePath } from "./file-block-parser";
import { MAX_FILE_BYTES, MAX_FILES, MAX_PATH_LENGTH } from "./limits";

/**
 * The single set of rules for the files of a project: the orchestrator
 * (`generate.ts`, at file-end), the PATCH files route and the sandbox build
 * all use these, so a file is never stored that the sandbox would refuse.
 *
 * Allowlist: canonical relative paths under `src/` or `public/` (segments
 * `[A-Za-z0-9_.@-]+`), minus template files, at most MAX_FILES files of at
 * most MAX_FILE_BYTES each, unique case-insensitively (the build output lands
 * on a possibly case-insensitive host filesystem).
 */

export type ProjectFile = { path: string; content: string };
export type SkippedFile = { path: string; error: string };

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
export const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const TAR_NAME_MAX = 100;
const TAR_PREFIX_MAX = 155;

/** Splits a path into ustar `name` and `prefix`, or null if it cannot fit. */
export function splitUstarName(
  p: string,
): { name: string; prefix: string } | null {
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

/** `a/b/c` -> [`a`, `a/b`] */
export function parentDirs(p: string): string[] {
  const parts = p.split("/");
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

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

const shownPath = (file: ProjectFile) =>
  JSON.stringify(String(file.path).slice(0, 250));

/** Rules for one file on its own: path, text content, size. */
function ownError(file: ProjectFile): string | null {
  const shown = shownPath(file);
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
  return null;
}

/**
 * Whether `file` may be written into a project that already holds `known`
 * (paths). Writing a known path again is an update. Returns the reason it
 * may not, or null.
 */
export function admitFileError(
  file: ProjectFile,
  known: readonly string[],
): string | null {
  const own = ownError(file);
  if (own) {
    return own;
  }
  if (known.includes(file.path)) {
    return null;
  }
  const shown = shownPath(file);
  const key = file.path.toLowerCase();
  const keys = new Set(known.map((p) => p.toLowerCase()));
  if (keys.has(key)) {
    return `File path ${shown} differs only in letter case from an existing file.`;
  }
  if (known.length >= MAX_FILES) {
    return `Too many files: the project already has ${known.length} (max ${MAX_FILES}).`;
  }
  const prefix = `${key}/`;
  if (
    parentDirs(key).some((d) => keys.has(d)) ||
    [...keys].some((k) => k.startsWith(prefix))
  ) {
    return `File path ${shown} conflicts with an existing file or folder of the same name.`;
  }
  return null;
}

/**
 * Splits files into the buildable project and the files it leaves out (with
 * the reason), in order: a file is kept when it is valid on its own and fits
 * the files kept before it.
 */
export function partitionProjectFiles(files: readonly ProjectFile[]): {
  valid: ProjectFile[];
  skipped: SkippedFile[];
} {
  const valid: ProjectFile[] = [];
  const skipped: SkippedFile[] = [];
  const paths: string[] = [];
  for (const file of files) {
    const error = paths.includes(file.path)
      ? `Duplicate file path ${shownPath(file)}.`
      : admitFileError(file, paths);
    if (error) {
      skipped.push({ path: String(file.path), error });
    } else {
      valid.push(file);
      paths.push(file.path);
    }
  }
  return { valid, skipped };
}

/**
 * Checks a whole project; the first violation fails it. Same rules as
 * `partitionProjectFiles`.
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
  const first = partitionProjectFiles(files).skipped[0];
  return first ? { ok: false, error: first.error } : { ok: true };
}
