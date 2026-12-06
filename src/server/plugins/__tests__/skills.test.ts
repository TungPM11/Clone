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
