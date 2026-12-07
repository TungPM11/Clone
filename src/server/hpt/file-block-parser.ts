import { MAX_FILE_BYTES, MAX_FILES, MAX_PATH_LENGTH } from "./limits";

export type ParserEvent =
  | { type: "text"; text: string }
  | { type: "file-start"; path: string }
  | { type: "file-chunk"; path: string; text: string }
  | { type: "file-end"; path: string; content: string }
  | {
      type: "file-abort";
      path: string;
      reason: "unclosed" | "invalid-path" | "too-large" | "too-many-files";
    };

/** Returns a normalized relative path, or null if it is unsafe. */
export function sanitizeFilePath(raw: string): string | null {
  let path = raw.trim().replace(/\\/g, "/");
  while (path.startsWith("./")) {
    path = path.slice(2);
  }
  if (path === "" || path.length > MAX_PATH_LENGTH) {
    return null;
  }
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    return null;
  }
  if (path.split("/").some((segment) => segment === "..")) {
    return null;
  }
  if (path.startsWith("node_modules/") || path.startsWith(".git/")) {
    return null;
  }
  return path;
}

const FENCE = "```";
const HEADER_PREFIX = "// file:";
const MAX_HELD_LINE = 100;

// CommonMark allows up to three spaces of indentation before a fence.
const OPENER_LINE = /^ {0,3}```[^`\r\n]*\r?\n$/;
const CLOSER_LINE = /^ {0,3}```[ \t]*\r?\n$/;
const CLOSER_PARTIAL = /^ {0,3}```[ \t\r]*$/;
const MAX_HEADER_LINE = HEADER_PREFIX.length + 2 * MAX_PATH_LENGTH;

// Incomplete line that is still a prefix of an (indented) fence line.
const fencePrefix = (p: string): boolean => {
  const rest = p.replace(/^ {0,3}/, "");
  return !rest.startsWith(" ") && FENCE.startsWith(rest);
};
const openerPrefix = (p: string): boolean => {
  const rest = p.replace(/^ {0,3}/, "");
  return rest.startsWith(FENCE) && !rest.includes("`", 3);
};
const HEADER_LINE = /^\/\/ file:[ \t]*(.*?)[ \t\r]*\n$/;

type State = "text" | "header" | "file" | "skip";

/**
 * Incremental parser for fenced file blocks:
 *
 *   ```tsx
 *   // file: src/App.tsx
 *   ...content...
 *   ```
 *
 * State machine (line oriented; a line is only held back while it could still
 * turn out to be a fence or header, so any chunk split gives the same result):
 *   text   - outside blocks; a fence line moves to `header`
 *   header - the line after an opening fence; `// file: <path>` starts a file
 *            (-> file, or skip when rejected), anything else makes the fence a
 *            plain code block that stays text
 *   file   - collecting content until a bare closing fence line
 *   skip   - discarding a rejected/aborted block up to its closing fence
 *
 * Duplicate paths: every block is reported. The consumer applies `file-end`
 * events in order, so the last block for a path wins. A repeated path does not
 * count against MAX_FILES.
 *
 * A block that never closes never produces `file-end`; end() aborts it.
 */
export function createFileBlockParser(): {
  push(chunk: string): ParserEvent[];
  end(): ParserEvent[];
} {
  let state: State = "text";
  let pending = ""; // current incomplete line, held back
  let midLine = false; // rest of the current line was already flushed
  let plainFence = false; // inside a non-file code block (text state)
  let fenceLine = ""; // opening fence line held while in header state
  let path = "";
  let content = "";
  let bytes = 0;
  const seen = new Set<string>();
  let out: ParserEvent[] = [];

  const emitText = (text: string) => {
    if (text === "") {
      return;
    }
    const last = out.at(-1);
    if (last?.type === "text") {
      last.text += text;
    } else {
      out.push({ type: "text", text });
    }
  };

  const emitChunk = (text: string) => {
    if (text === "") {
      return;
    }
    const last = out.at(-1);
    if (last?.type === "file-chunk" && last.path === path) {
      last.text += text;
    } else {
      out.push({ type: "file-chunk", path, text });
    }
  };

  const reset = () => {
    state = "text";
    pending = "";
    midLine = false;
    plainFence = false;
    fenceLine = "";
    content = "";
    bytes = 0;
  };

  // Can `p` (an incomplete line) still become a line we need to act on?
  const canStillMatch = (p: string): boolean => {
    if (p.length > (state === "header" ? MAX_HEADER_LINE : MAX_HELD_LINE)) {
      return false;
    }
    switch (state) {
      case "text":
        return plainFence
          ? fencePrefix(p) || CLOSER_PARTIAL.test(p)
          : fencePrefix(p) || openerPrefix(p);
      case "header":
        return HEADER_PREFIX.startsWith(p) || p.startsWith(HEADER_PREFIX);
      default:
        return fencePrefix(p) || CLOSER_PARTIAL.test(p);
    }
  };

  const addContent = (piece: string) => {
    bytes += Buffer.byteLength(piece);
    if (bytes > MAX_FILE_BYTES) {
      out.push({ type: "file-abort", path, reason: "too-large" });
      content = "";
      state = "skip";
      return;
    }
    content += piece;
    emitChunk(piece);
  };

  const emitBody = (piece: string) => {
    if (state === "text") {
      emitText(piece);
    } else if (state === "file") {
      addContent(piece);
    }
  };

  const failHeader = (rest: string) => {
    emitText(fenceLine + rest);
    plainFence = true;
    state = "text";
    fenceLine = "";
  };

  const onTextLine = (line: string) => {
    if (plainFence) {
      if (CLOSER_LINE.test(line)) {
        plainFence = false;
      }
      emitText(line);
    } else if (OPENER_LINE.test(line)) {
      fenceLine = line;
      state = "header";
    } else {
      emitText(line);
    }
  };

  const startFile = (raw: string) => {
    const clean = sanitizeFilePath(raw);
    fenceLine = "";
    if (clean === null) {
      out.push({ type: "file-abort", path: raw, reason: "invalid-path" });
      state = "skip";
    } else if (!seen.has(clean) && seen.size >= MAX_FILES) {
      out.push({ type: "file-abort", path: clean, reason: "too-many-files" });
      state = "skip";
    } else {
      seen.add(clean);
      path = clean;
      content = "";
      bytes = 0;
      state = "file";
      out.push({ type: "file-start", path });
    }
  };

  const onHeaderLine = (line: string) => {
    const match = HEADER_LINE.exec(line);
    if (match) {
      startFile(match[1] ?? "");
      return;
    }
    failHeader(line);
    if (CLOSER_LINE.test(line)) {
      plainFence = false;
    }
  };

  const onBodyLine = (line: string) => {
    if (!CLOSER_LINE.test(line)) {
      emitBody(line);
      return;
    }
    if (state === "file") {
      out.push({ type: "file-end", path, content });
    }
    content = "";
    state = "text";
  };

  const onLine = (line: string) => {
    if (state === "text") {
      onTextLine(line);
    } else if (state === "header") {
      onHeaderLine(line);
    } else {
      onBodyLine(line);
    }
  };

  // An incomplete line that can no longer be a fence/header: flush it.
  const flushPartial = () => {
    if (state === "header") {
      if (pending.startsWith(HEADER_PREFIX)) {
        // Header line past MAX_HEADER_LINE with no newline: invalid path.
        out.push({
          type: "file-abort",
          path: pending.slice(HEADER_PREFIX.length).trim(),
          reason: "invalid-path",
        });
        fenceLine = "";
        state = "skip";
      } else {
        failHeader(pending);
      }
    } else {
      emitBody(pending);
    }
    pending = "";
    midLine = true;
  };

  const consume = (piece: string, complete: boolean) => {
    if (midLine) {
      emitBody(piece);
      midLine = !complete;
      return;
    }
    pending += piece;
    if (complete) {
      const line = pending;
      pending = "";
      onLine(line);
    } else if (!canStillMatch(pending)) {
      flushPartial();
    }
  };

  const push = (chunk: string): ParserEvent[] => {
    out = [];
    let input = chunk;
    while (input !== "") {
      const nl = input.indexOf("\n");
      consume(nl === -1 ? input : input.slice(0, nl + 1), nl !== -1);
      input = nl === -1 ? "" : input.slice(nl + 1);
    }
    return out;
  };

  const end = (): ParserEvent[] => {
    out = [];
    if (state === "text") {
      emitText(pending);
    } else if (state === "header") {
      emitText(fenceLine + pending);
    } else if (state === "file") {
      if (CLOSER_PARTIAL.test(pending)) {
        out.push({ type: "file-end", path, content });
      } else {
        out.push({ type: "file-abort", path, reason: "unclosed" });
      }
    }
    // "skip": its abort event was already emitted when the block was rejected.
    const result = out;
    reset();
    seen.clear();
    return result;
  };

  return { push, end };
}
