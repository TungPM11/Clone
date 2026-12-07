import { describe, expect, it } from "vitest";
import {
  createFileBlockParser,
  type ParserEvent,
  sanitizeFilePath,
} from "../file-block-parser";
import { MAX_FILE_BYTES, MAX_FILES, MAX_PATH_LENGTH } from "../limits";

function run(chunks: string[]): ParserEvent[] {
  const parser = createFileBlockParser();
  const events: ParserEvent[] = [];
  for (const chunk of chunks) {
    events.push(...parser.push(chunk));
  }
  events.push(...parser.end());
  return events;
}

// Merge adjacent text / file-chunk events so chunking does not matter.
function coalesce(events: ParserEvent[]): ParserEvent[] {
  const out: ParserEvent[] = [];
  for (const event of events) {
    const last = out.at(-1);
    if (last && event.type === "text" && last.type === "text") {
      out[out.length - 1] = { type: "text", text: last.text + event.text };
    } else if (
      last &&
      event.type === "file-chunk" &&
      last.type === "file-chunk" &&
      last.path === event.path
    ) {
      out[out.length - 1] = { ...last, text: last.text + event.text };
    } else {
      out.push(event);
    }
  }
  return out;
}

const block = (path: string, body: string) =>
  `\`\`\`tsx\n// file: ${path}\n${body}\`\`\`\n`;

describe("sanitizeFilePath", () => {
  it("normalizes backslashes", () => {
    expect(sanitizeFilePath("src\\a.tsx")).toBe("src/a.tsx");
  });

  it("strips a leading ./", () => {
    expect(sanitizeFilePath("./src/a.tsx")).toBe("src/a.tsx");
  });

  it("rejects unsafe paths", () => {
    for (const bad of [
      "",
      "   ",
      "../x",
      "a/../b",
      "/etc/passwd",
      "C:\\x",
      "node_modules/a.js",
      ".git/config",
      "a".repeat(MAX_PATH_LENGTH + 1),
    ]) {
      expect(sanitizeFilePath(bad)).toBeNull();
    }
  });

  it("accepts a path of exactly MAX_PATH_LENGTH", () => {
    const p = "a".repeat(MAX_PATH_LENGTH);
    expect(sanitizeFilePath(p)).toBe(p);
  });
});

describe("createFileBlockParser", () => {
  it("parses one file block between prose", () => {
    const events = coalesce(
      run([`Here you go:\n${block("src/App.tsx", "const a = 1;\n")}Done.\n`]),
    );
    expect(events).toEqual([
      { type: "text", text: "Here you go:\n" },
      { type: "file-start", path: "src/App.tsx" },
      { type: "file-chunk", path: "src/App.tsx", text: "const a = 1;\n" },
      { type: "file-end", path: "src/App.tsx", content: "const a = 1;\n" },
      { type: "text", text: "Done.\n" },
    ]);
  });

  it("handles the opening fence split across chunks", () => {
    const events = coalesce(
      run(["``", "`tsx\n// file: src/App.tsx", "\nx\n```\n"]),
    );
    expect(events).toEqual([
      { type: "file-start", path: "src/App.tsx" },
      { type: "file-chunk", path: "src/App.tsx", text: "x\n" },
      { type: "file-end", path: "src/App.tsx", content: "x\n" },
    ]);
  });

  it("handles the closing fence split across chunks", () => {
    const events = coalesce(run(["```tsx\n// file: a.ts\nx\n``", "`", "\nok"]));
    expect(events.map((e) => e.type)).toEqual([
      "file-start",
      "file-chunk",
      "file-end",
      "text",
    ]);
    expect(events[2]).toEqual({
      type: "file-end",
      path: "a.ts",
      content: "x\n",
    });
  });

  it("closes a block whose final fence has no trailing newline", () => {
    const events = run(["```tsx\n// file: a.ts\nx\n```"]);
    expect(events.at(-1)).toEqual({
      type: "file-end",
      path: "a.ts",
      content: "x\n",
    });
  });

  it("parses two files in one reply", () => {
    const events = coalesce(
      run([`${block("a.ts", "A\n")}between\n${block("b/c.ts", "B\n")}`]),
    );
    expect(events.filter((e) => e.type === "file-end")).toEqual([
      { type: "file-end", path: "a.ts", content: "A\n" },
      { type: "file-end", path: "b/c.ts", content: "B\n" },
    ]);
    expect(events).toContainEqual({ type: "text", text: "between\n" });
  });

  it("end() with an unclosed block emits file-abort unclosed and no file-end", () => {
    const events = run(["```tsx\n// file: a.ts\npartial\n"]);
    expect(events.some((e) => e.type === "file-end")).toBe(false);
    expect(events.at(-1)).toEqual({
      type: "file-abort",
      path: "a.ts",
      reason: "unclosed",
    });
  });

  it("keeps closed files before an unclosed one", () => {
    const unclosed = "```tsx\n// file: b.ts\nhalf";
    const events = run([block("a.ts", "A\n") + unclosed]);
    const ends = events.filter((e) => e.type === "file-end");
    expect(ends).toEqual([{ type: "file-end", path: "a.ts", content: "A\n" }]);
    expect(events.at(-1)).toEqual({
      type: "file-abort",
      path: "b.ts",
      reason: "unclosed",
    });
  });

  it("rejects ../x, /etc/passwd, node_modules/a.js, .git/config and a 201-char path with file-abort invalid-path", () => {
    const paths = [
      "../x",
      "/etc/passwd",
      "node_modules/a.js",
      ".git/config",
      "a".repeat(201),
    ];
    for (const p of paths) {
      const events = run([block(p, "secret\n"), "after\n"]);
      expect(events).toEqual([
        { type: "file-abort", path: p, reason: "invalid-path" },
        { type: "text", text: "after\n" },
      ]);
    }
  });

  it("41st file emits file-abort too-many-files", () => {
    let reply = "";
    for (let i = 0; i <= MAX_FILES; i++) {
      reply += block(`f${i}.ts`, "x\n");
    }
    const events = run([reply]);
    expect(events.filter((e) => e.type === "file-end")).toHaveLength(MAX_FILES);
    expect(events.at(-1)).toEqual({
      type: "file-abort",
      path: `f${MAX_FILES}.ts`,
      reason: "too-many-files",
    });
  });

  it("a file over MAX_FILE_BYTES emits file-abort too-large", () => {
    const line = `${"x".repeat(999)}\n`;
    const body = line.repeat(Math.ceil(MAX_FILE_BYTES / line.length) + 1);
    const events = run([block("big.ts", body), "after\n"]);
    expect(events.some((e) => e.type === "file-end")).toBe(false);
    expect(events).toContainEqual({
      type: "file-abort",
      path: "big.ts",
      reason: "too-large",
    });
    expect(events.filter((e) => e.type === "file-abort")).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: "text", text: "after\n" });
  });

  it('a fenced block without a "// file:" line is treated as text', () => {
    const reply = "Look:\n```js\nconsole.log(1);\n```\nThen:\n";
    const events = coalesce(run([reply]));
    expect(events).toEqual([{ type: "text", text: reply }]);
  });

  it("a non-file block does not make its closing fence start a block", () => {
    const reply = "```js\nx\n```\n// file: not-a-header.ts\n";
    expect(coalesce(run([reply]))).toEqual([{ type: "text", text: reply }]);
  });

  it("an unterminated fence-like prefix at end() is flushed as text", () => {
    expect(coalesce(run(["hi\n``"]))).toEqual([
      { type: "text", text: "hi\n``" },
    ]);
  });

  it("duplicate paths: both blocks are reported in order, so the last wins", () => {
    // The parser reports every block; the consumer applies file-end events in
    // order, so the second block for a path replaces the first. A duplicate
    // does not count against MAX_FILES.
    const events = coalesce(
      run([block("a.ts", "one\n") + block("a.ts", "two\n")]),
    );
    const ends = events.filter((e) => e.type === "file-end");
    expect(ends).toEqual([
      { type: "file-end", path: "a.ts", content: "one\n" },
      { type: "file-end", path: "a.ts", content: "two\n" },
    ]);
    const files = new Map<string, string>();
    for (const e of ends) {
      if (e.type === "file-end") {
        files.set(e.path, e.content);
      }
    }
    expect(files.get("a.ts")).toBe("two\n");
  });

  it("parsing char-by-char yields the same events as one chunk", () => {
    const reply =
      "Intro text with `inline` code\n" +
      block(
        "src/App.tsx",
        "export default function App() {\n  return null;\n}\n",
      ) +
      "```js\nplain();\n```\n" +
      block("../evil.ts", "no\n") +
      block("src\\b.ts", "const s = '``';\n") +
      "```tsx\n// file: c.ts\nunclosed tail";
    const whole = coalesce(run([reply]));
    const chars = coalesce(run([...reply]));
    expect(chars).toEqual(whole);
    expect(whole.some((e) => e.type === "file-end")).toBe(true);
    expect(whole.at(-1)).toMatchObject({
      type: "file-abort",
      reason: "unclosed",
    });
  });

  it("is chunk-boundary independent at every split point", () => {
    const reply = `pre\n${block("a.ts", "A\n")}mid\n${block("b.ts", "B\n")}post`;
    const whole = coalesce(run([reply]));
    for (let i = 1; i < reply.length; i++) {
      expect(coalesce(run([reply.slice(0, i), reply.slice(i)]))).toEqual(whole);
    }
  });

  it("aborts an endless header line after a bounded amount of input", () => {
    const parser = createFileBlockParser();
    const events: ParserEvent[] = [...parser.push("```tsx\n// file: ")];
    let fed = 0;
    while (fed < 100_000 && !events.some((e) => e.type === "file-abort")) {
      events.push(...parser.push("xxxxxxxxxx"));
      fed += 10;
    }
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "file-abort",
      reason: "invalid-path",
    });
    expect(fed).toBeLessThanOrEqual(2 * MAX_PATH_LENGTH + 10);
    // The rest of that block is discarded; parsing resumes after its closer.
    const rest = [...parser.push("yyyy\nmore\n```\nafter\n"), ...parser.end()];
    expect(rest).toEqual([{ type: "text", text: "after\n" }]);
  });

  describe("indented fences", () => {
    const indented = "```tsx\n// file: a.ts\nA\n  ```\ntail\n";
    const two =
      "```tsx\n// file: a.ts\nA\n   ```\n```tsx\n// file: b.ts\nB\n```\n";

    it("closes a file with a fence indented by up to three spaces", () => {
      expect(coalesce(run([indented]))).toEqual([
        { type: "file-start", path: "a.ts" },
        { type: "file-chunk", path: "a.ts", text: "A\n" },
        { type: "file-end", path: "a.ts", content: "A\n" },
        { type: "text", text: "tail\n" },
      ]);
    });

    it("an indented closer does not swallow the next block", () => {
      const ends = coalesce(run([two])).filter((e) => e.type === "file-end");
      expect(ends).toEqual([
        { type: "file-end", path: "a.ts", content: "A\n" },
        { type: "file-end", path: "b.ts", content: "B\n" },
      ]);
    });

    it("accepts an indented opening fence", () => {
      const events = coalesce(run(["  ```tsx\n// file: a.ts\nA\n```\n"]));
      expect(events.at(-1)).toEqual({
        type: "file-end",
        path: "a.ts",
        content: "A\n",
      });
    });

    it("four spaces is content, not a closing fence", () => {
      const events = coalesce(run(["```tsx\n// file: a.ts\n    ```\n```\n"]));
      expect(events.at(-1)).toEqual({
        type: "file-end",
        path: "a.ts",
        content: "    ```\n",
      });
    });

    it("char-by-char equals one chunk for indented fences", () => {
      for (const input of [indented, two, `${two}  \`\`\``]) {
        expect(coalesce(run([...input]))).toEqual(coalesce(run([input])));
      }
    });
  });
});
