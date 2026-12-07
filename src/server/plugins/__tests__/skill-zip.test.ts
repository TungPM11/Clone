import { strToU8, type Zippable, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  extractSkillFromZip,
  MAX_ZIP_BYTES,
  SkillZipError,
} from "@/server/plugins/skill-zip";

const SKILL = "---\nname: zipped\ndescription: From a zip.\n---\n# Zipped\n";

function zipError(zip: Uint8Array): SkillZipError {
  try {
    extractSkillFromZip(zip);
  } catch (error) {
    expect(error).toBeInstanceOf(SkillZipError);
    return error as SkillZipError;
  }
  throw new Error("expected a SkillZipError");
}

const zip = (files: Zippable) => zipSync(files, { level: 6 });

/**
 * Rewrites the uncompressed size declared by every local and central header,
 * so the archive lies about how big its entries are.
 */
function forgeOriginalSizes(data: Uint8Array, size: number): Uint8Array {
  const out = data.slice();
  const view = new DataView(out.buffer);
  const eocd = out.length - 22;
  expect(view.getUint32(eocd, true)).toBe(0x06054b50);
  const entries = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  for (let i = 0; i < entries; i += 1) {
    expect(view.getUint32(offset, true)).toBe(0x02014b50);
    view.setUint32(offset + 24, size, true);
    const local = view.getUint32(offset + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    view.setUint32(local + 22, size, true);
    offset +=
      46 +
      view.getUint16(offset + 28, true) +
      view.getUint16(offset + 30, true) +
      view.getUint16(offset + 32, true);
  }
  return out;
}

describe("extractSkillFromZip", () => {
  it("reads SKILL.md at the root", () => {
    const data = zip({
      "SKILL.md": strToU8(SKILL),
      "README.md": strToU8("ignored"),
      "scripts/run.sh": strToU8("echo hi"),
    });
    expect(extractSkillFromZip(data)).toEqual({ text: SKILL });

    // The text is returned exactly, BOM and CRLF included.
    const exact = `﻿${SKILL.replaceAll("\n", "\r\n")}`;
    expect(extractSkillFromZip(zip({ "SKILL.md": strToU8(exact) }))).toEqual({
      text: exact,
    });
  });

  it("reads SKILL.md inside one top-level folder", () => {
    const data = zip({
      "my-skill/": new Uint8Array(0),
      "my-skill/SKILL.md": strToU8(SKILL),
      "my-skill/references/a/SKILL.md": strToU8("nested deeper: ignored"),
      "my-skill/notes.md": strToU8("ignored"),
    });
    expect(extractSkillFromZip(data)).toEqual({ text: SKILL });

    // Stored (uncompressed) entries work too.
    const stored = zipSync({ "x/SKILL.md": [strToU8(SKILL), { level: 0 }] });
    expect(extractSkillFromZip(stored)).toEqual({ text: SKILL });
  });

  it("ignores ../evil.md, /abs/path and symlink-like entries", () => {
    const data = zip({
      "../evil.md": strToU8("evil"),
      "/abs/path": strToU8("abs"),
      "C:/windows/SKILL.md": strToU8("drive"),
      "a\\SKILL.md": strToU8("backslash"),
      // A unix symlink entry (mode 0120777): never followed, never read.
      link: [strToU8("../../etc/passwd"), { os: 3, attrs: 0o120777 << 16 }],
      "SKILL.md": strToU8(SKILL),
    });
    expect(extractSkillFromZip(data)).toEqual({ text: SKILL });
  });

  it.each([
    "../SKILL.md",
    "/SKILL.md",
    "x/../SKILL.md",
    "a\\SKILL.md",
    "./SKILL.md",
    "a//SKILL.md",
    "C:/SKILL.md",
    "skill.md",
    "SKILL.md/",
    "x/y/SKILL.md",
  ])("does not accept %j as the skill", (name) => {
    const data = zip({ [name]: strToU8(SKILL), "README.md": strToU8("x") });
    expect(zipError(data).message).toBe("The ZIP has no SKILL.md file");
  });

  it("rejects a 1 MB+ compressed file", () => {
    const big = new Uint8Array(MAX_ZIP_BYTES + 1);
    expect(MAX_ZIP_BYTES).toBe(1_048_576);
    expect(zipError(big).message).toBe("The ZIP file is larger than 1 MB");
  });

  it("rejects a zip bomb (a 10 KB zip that expands past 5 MB) before inflating", () => {
    // Honest sizes: the declared expansion alone is refused.
    const zeros = new Uint8Array(8 * 1024 * 1024);
    const honest = zip({ "SKILL.md": zeros });
    expect(honest.length).toBeLessThan(20_000);
    expect(zipError(honest).message).toBe("The ZIP expands to more than 5 MB");

    // The same bomb as a non-skill entry is refused too, never inflated.
    const other = zip({ "SKILL.md": strToU8(SKILL), "blob.bin": zeros });
    expect(zipError(other).message).toBe("The ZIP expands to more than 5 MB");

    // Many entries that are each under 5 MB but together over it.
    const many: Zippable = { "SKILL.md": strToU8(SKILL) };
    for (let i = 0; i < 6; i += 1) {
      many[`part-${i}.bin`] = new Uint8Array(1024 * 1024);
    }
    expect(zipError(zip(many)).message).toBe(
      "The ZIP expands to more than 5 MB",
    );

    // Forged sizes: the headers claim 40 bytes, the data inflates to 8 MB.
    // The streaming counter stops at the first chunk past 100 KB.
    const forged = forgeOriginalSizes(zip({ "SKILL.md": zeros }), 40);
    const started = performance.now();
    expect(zipError(forged).message).toBe("SKILL.md is larger than 100 KB");
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("rejects SKILL.md over 100 KB", () => {
    const text = `# Big\n${"x".repeat(102_400)}`;
    expect(zipError(zip({ "SKILL.md": strToU8(text) })).message).toBe(
      "SKILL.md is larger than 100 KB",
    );
    // Exactly 100 KB is fine.
    const exact = `# Big\n${"x".repeat(102_400 - 6)}`;
    expect(extractSkillFromZip(zip({ "SKILL.md": strToU8(exact) }))).toEqual({
      text: exact,
    });
  });

  it("rejects 201 entries", () => {
    const files: Zippable = { "SKILL.md": strToU8(SKILL) };
    for (let i = 0; i < 199; i += 1) {
      files[`f${i}.txt`] = strToU8("x");
    }
    expect(extractSkillFromZip(zip(files))).toEqual({ text: SKILL });
    files.extra = strToU8("x");
    expect(zipError(zip(files)).message).toBe(
      "The ZIP has more than 200 entries",
    );
  });

  it("rejects a zip without SKILL.md", () => {
    expect(zipError(zip({ "README.md": strToU8("x") })).message).toBe(
      "The ZIP has no SKILL.md file",
    );
    expect(zipError(zip({})).message).toBe("The ZIP has no SKILL.md file");
  });

  it("rejects two SKILL.md files in different folders", () => {
    expect(
      zipError(
        zip({ "a/SKILL.md": strToU8(SKILL), "b/SKILL.md": strToU8(SKILL) }),
      ).message,
    ).toBe("The ZIP has more than one SKILL.md file");
    expect(
      zipError(
        zip({ "SKILL.md": strToU8(SKILL), "a/SKILL.md": strToU8(SKILL) }),
      ).message,
    ).toBe("The ZIP has more than one SKILL.md file");
  });

  it("rejects binary garbage as SKILL.md", () => {
    const garbage = new Uint8Array([0xff, 0xfe, 0x00, 0x81, 0xc3, 0x28, 0x80]);
    expect(zipError(zip({ "SKILL.md": garbage })).message).toBe(
      "SKILL.md is not valid UTF-8 text",
    );
    // Valid UTF-8 but with a NUL byte.
    expect(zipError(zip({ "SKILL.md": strToU8("# A\0B") })).message).toBe(
      "SKILL.md is not valid UTF-8 text",
    );
  });

  it("rejects bytes that are not a ZIP", () => {
    for (const bytes of [
      new Uint8Array(0),
      strToU8("# Just markdown, not a zip"),
      new Uint8Array(5000).map((_, i) => (i * 7919) % 251),
    ]) {
      expect(zipError(bytes).message).toBe("The file is not a valid ZIP");
    }
  });
});
