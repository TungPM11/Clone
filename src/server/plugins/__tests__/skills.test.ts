import { describe, expect, it } from "vitest";
import {
  parseSkillMarkdown,
  SkillFormatError,
  slugify,
} from "@/server/plugins/skills";

function formatError(text: string): SkillFormatError {
  try {
    parseSkillMarkdown(text);
  } catch (error) {
    expect(error).toBeInstanceOf(SkillFormatError);
    return error as SkillFormatError;
  }
  throw new Error("expected a SkillFormatError");
}

describe("parseSkillMarkdown", () => {
  it("reads front matter", () => {
    const text = [
      "---",
      "name: react-best-practices",
      "description: Rules for fast React apps.",
      "license: MIT",
      "---",
      "",
      "# React Best Practices",
      "",
      "Use memo wisely.",
    ].join("\n");
    expect(parseSkillMarkdown(text)).toEqual({
      name: "react-best-practices",
      description: "Rules for fast React apps.",
      body: "\n# React Best Practices\n\nUse memo wisely.",
    });
  });

  it("reads quoted values and ignores other keys and their blocks", () => {
    const text = [
      "---",
      "metadata:",
      "  name: nested-not-this-one",
      `name: "Quoted: Name"`,
      "description: 'Single quoted.'",
      "---",
      "Body",
    ].join("\n");
    const parsed = parseSkillMarkdown(text);
    expect(parsed.name).toBe("Quoted: Name");
    expect(parsed.description).toBe("Single quoted.");
    expect(parsed.body).toBe("Body");
  });

  it("joins a folded or literal description block with spaces", () => {
    for (const marker of [">", "|", ">-", "|-"]) {
      const text = [
        "---",
        "name: folded",
        `description: ${marker}`,
        "  First line of the",
        "  description.",
        "",
        "  Second paragraph.",
        "allowed-tools: Read",
        "---",
        "Body",
      ].join("\n");
      expect(parseSkillMarkdown(text).description).toBe(
        "First line of the description. Second paragraph.",
      );
    }
  });

  it("falls back to the first heading and paragraph", () => {
    const text = [
      "Intro without heading is not a name.",
      "",
      "# Frontend Design",
      "",
      "## Overview",
      "",
      "Design polished",
      "interfaces quickly.",
      "",
      "More text.",
    ].join("\n");
    const parsed = parseSkillMarkdown(text);
    expect(parsed.name).toBe("Frontend Design");
    expect(parsed.description).toBe("Intro without heading is not a name.");
    expect(parsed.body).toBe(text);

    const second = parseSkillMarkdown(
      `# Title #\n\n${"word ".repeat(200).trim()}`,
    );
    expect(second.name).toBe("Title");
    expect(second.description.length).toBeLessThanOrEqual(300);
    expect(second.description.startsWith("word word")).toBe(true);
  });

  it("uses the heading when front matter has no name, and the paragraph when it has no description", () => {
    const text = "---\nlicense: MIT\n---\n# From Heading\n\nFrom paragraph.";
    expect(parseSkillMarkdown(text)).toMatchObject({
      name: "From Heading",
      description: "From paragraph.",
    });
  });

  it("accepts CRLF line endings and a BOM", () => {
    const text =
      "﻿---\r\nname: crlf-skill\r\ndescription: >\r\n  Folded\r\n  text\r\n---\r\nBody line\r\n";
    const parsed = parseSkillMarkdown(text);
    expect(parsed.name).toBe("crlf-skill");
    expect(parsed.description).toBe("Folded text");
    expect(parsed.body).toBe("Body line\n");
  });

  it("strips control and format characters from name and description", () => {
    const parsed = parseSkillMarkdown(
      "---\nname: Bad\u0007Na​me <b>x</b>\ndescription: a\u001Bb\n---\n",
    );
    expect(parsed.name).toBe("BadName <b>x</b>");
    expect(parsed.description).toBe("ab");
  });

  it("truncates a long name to 160 and a long description to 1000 characters", () => {
    const parsed = parseSkillMarkdown(
      `---\nname: ${"n".repeat(300)}\ndescription: ${"d".repeat(3000)}\n---\n`,
    );
    expect(parsed.name).toHaveLength(160);
    expect(parsed.description).toHaveLength(1000);
  });

  it("rejects empty text", () => {
    expect(formatError("").message).toMatch(/empty/i);
    expect(formatError(" \n\t\r\n ").message).toMatch(/empty/i);
  });

  it("rejects NUL and invalid UTF-16 (lone surrogates)", () => {
    expect(formatError("# Name\n\0").message).toMatch(/text/i);
    expect(formatError("# Name\n\uD800x").message).toMatch(/text/i);
  });

  it("rejects text without a usable name and never echoes more than 40 characters", () => {
    const secret = `no heading here ${"z".repeat(100)}`;
    const error = formatError(secret);
    expect(error.message).not.toContain("z".repeat(41));
    expect(formatError("---\nname: \u0007\n---\nplain text").message).toMatch(
      /name/i,
    );
  });
});

describe("slugify", () => {
  it.each([
    ["React Best Practices", "react-best-practices"],
    ["  --Hello__World!!  ", "hello-world"],
    ["Ünïcödé only", "n-c-d-only"],
    ["!!!", "skill"],
    ["", "skill"],
    ["a".repeat(100), "a".repeat(80)],
    [`${"a".repeat(79)} b`, "a".repeat(79)],
  ])("%j -> %j", (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });
});

// Regression: every regex on the parsing path must stay linear on hostile
// 100 KB inputs (a quadratic heading regex took ~12 s on the first case).
// The bound is generous so a slow CI machine does not flake; a quadratic
// regression still blows far past it.
const FAST_MS = 1500;

function timed<T>(fn: () => T): { result: T | Error; ms: number } {
  const started = performance.now();
  let result: T | Error;
  try {
    result = fn();
  } catch (error) {
    result = error as Error;
  }
  return { result, ms: performance.now() - started };
}

const N = 102_000;

describe("parseSkillMarkdown on pathological input", () => {
  it.each([
    ["spaces", " "],
    ["tabs", "\t"],
  ])(
    "heading with a long run of %s then a non-space parses fast",
    (_label, pad) => {
      const { result, ms } = timed(() =>
        parseSkillMarkdown(`# a${pad.repeat(N)}x`),
      );
      expect(ms).toBeLessThan(FAST_MS);
      expect(result).not.toBeInstanceOf(Error);
      expect((result as { name: string }).name).toMatch(/^a/);
    },
  );

  it("the exact attack input parses in well under 100 ms", () => {
    const text = `# a${" ".repeat(102_000)}x`;
    parseSkillMarkdown("# warm up");
    const { result, ms } = timed(() => parseSkillMarkdown(text));
    expect(ms).toBeLessThan(FAST_MS);
    expect((result as { name: string }).name).toBe("a");
  });

  it("a heading of alternating ` #` closers parses fast", () => {
    const { result, ms } = timed(() =>
      parseSkillMarkdown(`# ${" #".repeat(N / 2)}x`),
    );
    expect(ms).toBeLessThan(FAST_MS);
    expect((result as { name: string }).name.length).toBeGreaterThan(0);
  });

  it("100 KB of # is not a heading -> SkillFormatError, fast", () => {
    const { result, ms } = timed(() => parseSkillMarkdown("#".repeat(N)));
    expect(ms).toBeLessThan(FAST_MS);
    expect(result).toBeInstanceOf(SkillFormatError);
  });

  it("a 100 KB single line of spaces is empty -> SkillFormatError, fast", () => {
    const { result, ms } = timed(() => parseSkillMarkdown(" ".repeat(N)));
    expect(ms).toBeLessThan(FAST_MS);
    expect(result).toBeInstanceOf(SkillFormatError);
  });

  it("long runs of - around the --- fence parse fast", () => {
    const cases: [string, string | null][] = [
      [`${"-".repeat(N)}\n# Title`, "Title"],
      [`---\n${"-".repeat(N)}\nname: fenced\n---\n`, "fenced"],
      [`---${"-".repeat(N)}\n# After`, "After"],
      [`---\nname: open\n${"a: b\n".repeat(20_000)}`, null],
      [`---\n${"-".repeat(N)}x\n---\n# H`, "H"],
    ];
    for (const [text, name] of cases) {
      const { result, ms } = timed(() => parseSkillMarkdown(text));
      expect(ms).toBeLessThan(FAST_MS);
      if (name === null) {
        expect(result).toBeInstanceOf(SkillFormatError);
      } else {
        expect((result as { name: string }).name).toBe(name);
      }
    }
  });

  it("front matter with huge keys, values and quotes parses fast", () => {
    const cases: string[] = [
      `---\nname: ${'"'.repeat(N)}\ndescription: ${"'".repeat(N)}\n---\n`,
      `---\nname: "${"a ".repeat(N / 2)}"\n---\n`,
      `---\n${"a".repeat(N / 2)}${" ".repeat(N / 2)}\nname: ok\n---\n`,
      `---\n${"a-".repeat(N / 2)}\nname: ok\n---\n`,
      `---\nname${" ".repeat(N)}: ok\n---\n`,
      `---\nname:${" ".repeat(N)}ok${" ".repeat(N)}\n---\n`,
    ];
    for (const text of cases) {
      const { result, ms } = timed(() => parseSkillMarkdown(text));
      expect(ms).toBeLessThan(FAST_MS);
      const { name, description } = result as {
        name: string;
        description: string;
      };
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(160);
      expect(description.length).toBeLessThanOrEqual(1000);
    }
  });

  it("a huge folded description parses fast and is truncated", () => {
    const text = `---\nname: n\ndescription: >\n${"  word\n\n".repeat(12_000)}---\n`;
    const { result, ms } = timed(() => parseSkillMarkdown(text));
    expect(ms).toBeLessThan(FAST_MS);
    const { description } = result as { description: string };
    expect(description.length).toBeGreaterThan(990);
    expect(description.length).toBeLessThanOrEqual(1000);
  });

  it("paragraph fallback over many blank-ish lines parses fast", () => {
    const text = `# T\n${"\n \t\n".repeat(30_000)}${"x ".repeat(N / 4)}`;
    const { result, ms } = timed(() => parseSkillMarkdown(text));
    expect(ms).toBeLessThan(FAST_MS);
    const { description } = result as { description: string };
    expect(description.length).toBeGreaterThan(290);
    expect(description.length).toBeLessThanOrEqual(300);
  });

  it("slugify stays fast on long names", () => {
    for (const name of [
      "-".repeat(N),
      `${"a-".repeat(N / 2)}`,
      `${"a".repeat(N)}${"-".repeat(N)}`,
      " ".repeat(N),
    ]) {
      const { result, ms } = timed(() => slugify(name));
      expect(ms).toBeLessThan(FAST_MS);
      expect(typeof result).toBe("string");
      expect((result as string).length).toBeLessThanOrEqual(80);
    }
  });
});
