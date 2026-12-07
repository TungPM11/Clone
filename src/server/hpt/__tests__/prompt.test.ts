import { describe, expect, it } from "vitest";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limits";
import { createFileBlockParser } from "../file-block-parser";
import { DEFAULT_CONTEXT_CHARS, SANDBOX_PACKAGES } from "../limits";
import {
  buildTurns,
  EDIT_REMINDER,
  maxMessageChars,
  SYSTEM_PROMPT,
} from "../prompt";

const nonSystemChars = (turns: { role: string; content: string }[]) =>
  turns
    .filter((t) => t.role !== "system")
    .reduce((sum, t) => sum + t.content.length, 0);

describe("buildTurns", () => {
  it('system prompt teaches the "// file:" block protocol and lists SANDBOX_PACKAGES', () => {
    expect(SYSTEM_PROMPT).toContain("// file:");
    expect(SYSTEM_PROMPT).toContain("src/App.tsx");
    for (const pkg of SANDBOX_PACKAGES) {
      expect(SYSTEM_PROMPT).toContain(pkg);
    }
    expect(SYSTEM_PROMPT.toLowerCase()).not.toContain("v0");
  });

  it("no files → system + user turns only", () => {
    const turns = buildTurns({ history: [], files: [], userMessage: "hi" });
    expect(turns).toEqual([
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: "hi" },
    ]);
  });

  it("existing files appear in a context turn as path plus content", () => {
    const turns = buildTurns({
      history: [],
      files: [
        { path: "src/App.tsx", content: "export default function App() {}" },
      ],
      userMessage: "make it blue",
    });
    const ctx = turns[1];
    expect(ctx?.role).toBe("user");
    expect(ctx?.content).toContain("// file: src/App.tsx");
    expect(ctx?.content).toContain("export default function App() {}");
    expect(turns[2]?.role).toBe("assistant");
    expect(turns.at(-1)).toEqual({
      role: "user",
      content: `make it blue

${EDIT_REMINDER}`,
    });
  });

  it("when files exceed DEFAULT_CONTEXT_CHARS the largest files are omitted from content but all paths are still listed", () => {
    const big = "x".repeat(DEFAULT_CONTEXT_CHARS);
    const turns = buildTurns({
      history: [],
      files: [
        { path: "src/big.ts", content: big },
        { path: "src/App.tsx", content: "const small = 1;" },
      ],
      userMessage: "change it",
    });
    const all = turns.map((t) => t.content).join("\n");
    expect(all).toContain("const small = 1;");
    expect(all).not.toContain(big);
    expect(all).toContain("src/big.ts");
    expect(all).toMatch(/omitted|not shown/i);
    expect(nonSystemChars(turns)).toBeLessThanOrEqual(DEFAULT_CONTEXT_CHARS);
  });

  it("history keeps only the last 6 messages", () => {
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `msg-${i}`,
    }));
    const turns = buildTurns({ history, files: [], userMessage: "now" });
    expect(turns.map((t) => t.content)).toEqual([
      SYSTEM_PROMPT,
      "msg-4",
      "msg-5",
      "msg-6",
      "msg-7",
      "msg-8",
      "msg-9",
      "now",
    ]);
  });

  it("total character count never exceeds DEFAULT_CONTEXT_CHARS plus system prompt length", () => {
    const history = Array.from({ length: 6 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: "h".repeat(6000),
    }));
    const turns = buildTurns({
      history,
      files: [
        { path: "a.ts", content: "a".repeat(9000) },
        { path: "b.ts", content: "b".repeat(9000) },
      ],
      userMessage: "u".repeat(3000),
    });
    const total = turns.reduce((s, t) => s + t.content.length, 0);
    expect(total).toBeLessThanOrEqual(
      DEFAULT_CONTEXT_CHARS + SYSTEM_PROMPT.length,
    );
    expect(turns.at(-1)?.content).toBe(`${"u".repeat(3000)}

${EDIT_REMINDER}`);
  });

  it("an oversized user message drops history and file contents but keeps the file path list", () => {
    const msg = "m".repeat(DEFAULT_CONTEXT_CHARS + 500);
    const turns = buildTurns({
      history: [{ role: "user", content: "old" }],
      files: [
        { path: "src/App.tsx", content: "secret-content" },
        { path: "src/components/Hero.tsx", content: "hero" },
      ],
      userMessage: msg,
    });
    const all = turns.map((t) => t.content).join("\n");
    expect(all).not.toContain("secret-content");
    expect(all).not.toContain("old");
    expect(all).toContain("src/App.tsx");
    expect(all).toContain("src/components/Hero.tsx");
    expect(turns[0]).toEqual({ role: "system", content: SYSTEM_PROMPT });
    expect(turns.at(-1)).toEqual({
      role: "user",
      content: `${msg}

${EDIT_REMINDER}`,
    });
  });

  it("maxMessageChars is 3/4 of the budget, at least 1000, at most MAX_PROMPT_LENGTH", () => {
    expect(maxMessageChars(DEFAULT_CONTEXT_CHARS)).toBe(4500);
    expect(maxMessageChars(1000)).toBe(1000);
    expect(maxMessageChars(1_000_000)).toBe(MAX_PROMPT_LENGTH);
  });

  it("drops the oldest history first when the budget is tight", () => {
    const history = [
      { role: "user" as const, content: "o".repeat(5000) },
      { role: "assistant" as const, content: "recent" },
    ];
    const turns = buildTurns({
      history,
      files: [{ path: "a.ts", content: "a".repeat(15_000) }],
      userMessage: "u".repeat(4000),
    });
    const contents = turns.map((t) => t.content);
    expect(contents).toContain("recent");
    expect(contents).not.toContain("o".repeat(5000));
    expect(nonSystemChars(turns)).toBeLessThanOrEqual(DEFAULT_CONTEXT_CHARS);
  });
  // Manual run: on a follow-up ("change the heading ...") qwen2.5-coder:7b
  // answered "Done, I changed the heading" with no file block, imitating its
  // previous turn, whose saved content is only the summary sentence.
  it("a follow-up on existing files ends with a reminder to write the changed files as blocks", () => {
    const turns = buildTurns({
      history: [
        { role: "user", content: "make a page" },
        { role: "assistant", content: "I made a page." },
      ],
      files: [{ path: "src/App.tsx", content: "export default 1;" }],
      userMessage: "change the heading",
    });
    const last = turns.at(-1);
    expect(last?.role).toBe("user");
    expect(last?.content.startsWith("change the heading")).toBe(true);
    expect(last?.content).toContain(EDIT_REMINDER);
    expect(EDIT_REMINDER).toContain("// file:");
    // A pure question must not make the model rewrite files.
    expect(EDIT_REMINDER).toMatch(/only if you change something/i);
    expect(nonSystemChars(turns)).toBeLessThanOrEqual(DEFAULT_CONTEXT_CHARS);
  });
  it("uses the budget it is given: with a tiny budget file contents are omitted, every path is listed and the user message is kept", () => {
    const files = [
      { path: "src/App.tsx", content: "A".repeat(1500) },
      { path: "src/components/Hero.tsx", content: "H".repeat(800) },
    ];
    const turns = buildTurns({
      history: [
        { role: "user", content: "make a page" },
        { role: "assistant", content: "I made a page." },
      ],
      files,
      userMessage: "change the heading",
      budget: 1000,
    });
    const all = turns.map((t) => t.content).join("\n");
    expect(all).not.toContain("A".repeat(1500));
    expect(all).not.toContain("H".repeat(800));
    expect(all).toContain("src/App.tsx");
    expect(all).toContain("src/components/Hero.tsx");
    expect(all).toMatch(/omitted/i);
    expect(turns.at(-1)?.content.startsWith("change the heading")).toBe(true);
    expect(nonSystemChars(turns)).toBeLessThanOrEqual(1000);

    const roomy = buildTurns({
      history: [],
      files,
      userMessage: "change the heading",
      budget: 40_000,
    });
    expect(roomy.map((t) => t.content).join("\n")).toContain("A".repeat(1500));
  });
});

describe("SYSTEM_PROMPT worked example", () => {
  const parse = (chunkSize: number) => {
    const parser = createFileBlockParser();
    const events = [];
    for (let i = 0; i < SYSTEM_PROMPT.length; i += chunkSize) {
      events.push(...parser.push(SYSTEM_PROMPT.slice(i, i + chunkSize)));
    }
    events.push(...parser.end());
    return events;
  };

  for (const [label, size] of [
    ["one chunk", SYSTEM_PROMPT.length],
    ["7-character chunks", 7],
  ] as const) {
    it(`parses into exactly one src/App.tsx file (${label})`, () => {
      const events = parse(size);
      const ends = events.filter((e) => e.type === "file-end");
      expect(events.filter((e) => e.type === "file-abort")).toEqual([]);
      expect(ends).toHaveLength(1);
      expect(ends[0]?.path).toBe("src/App.tsx");
      expect(ends[0]?.content).toContain("export default");
    });
  }

  it("example content has no bare fence line", () => {
    const end = parse(SYSTEM_PROMPT.length).find((e) => e.type === "file-end");
    const lines = end?.content.split("\n") ?? [];
    expect(lines.some((l) => l.trim() === "```")).toBe(false);
  });
});
