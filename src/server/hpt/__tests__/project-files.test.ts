import { describe, expect, it } from "vitest";
import { MAX_FILE_BYTES, MAX_FILES } from "../limits";
import { admitFileError, partitionProjectFiles } from "../project-files";

const file = (path: string, content = "x") => ({ path, content });

describe("admitFileError", () => {
  it("accepts a valid new file and an update of a known file", () => {
    expect(admitFileError(file("src/App.tsx"), [])).toBeNull();
    expect(admitFileError(file("src/App.tsx"), ["src/App.tsx"])).toBeNull();
  });

  it("rejects files the sandbox cannot build", () => {
    for (const path of [
      "package.json",
      "index.html",
      "tailwind.config.ts",
      "README.md",
      "src/my file.tsx",
      "src/hpt-entry.tsx",
      "public/index.html",
    ]) {
      expect(admitFileError(file(path), []), path).toMatch(
        /invalid file path/i,
      );
    }
    expect(
      admitFileError(file("src/a.ts", "a".repeat(MAX_FILE_BYTES + 1)), []),
    ).toMatch(/too large/);
  });

  it("rejects a path that differs only in letter case from a known file", () => {
    expect(admitFileError(file("src/app.tsx"), ["src/App.tsx"])).toMatch(
      /letter case/,
    );
  });

  it("rejects a new file once the project has MAX_FILES files, but still allows updates", () => {
    const known = Array.from({ length: MAX_FILES }, (_, i) => `src/f${i}.ts`);
    expect(admitFileError(file("src/one-more.ts"), known)).toMatch(
      /too many files/i,
    );
    expect(admitFileError(file("src/f3.ts"), known)).toBeNull();
  });

  it("rejects a file that clashes with a known folder or file", () => {
    expect(admitFileError(file("src/a"), ["src/a/b.ts"])).toMatch(/conflicts/);
    expect(admitFileError(file("src/A/b.ts"), ["src/a"])).toMatch(/conflicts/);
  });
});

describe("partitionProjectFiles", () => {
  it("keeps valid files in order and lists the skipped ones with reasons", () => {
    const result = partitionProjectFiles([
      file("src/App.tsx"),
      file("package.json"),
      file("src/app.tsx"),
      file("src/b.ts"),
    ]);
    expect(result.valid.map((f) => f.path)).toEqual([
      "src/App.tsx",
      "src/b.ts",
    ]);
    expect(result.skipped.map((s) => s.path)).toEqual([
      "package.json",
      "src/app.tsx",
    ]);
    expect(result.skipped[0]?.error).toMatch(/package\.json/);
  });

  it("skips files past MAX_FILES and exact duplicates", () => {
    const many = Array.from({ length: MAX_FILES + 2 }, (_, i) =>
      file(`src/f${i}.ts`),
    );
    const result = partitionProjectFiles([...many, file("src/f0.ts")]);
    expect(result.valid).toHaveLength(MAX_FILES);
    expect(result.skipped.map((s) => s.path)).toEqual([
      `src/f${MAX_FILES}.ts`,
      `src/f${MAX_FILES + 1}.ts`,
      "src/f0.ts",
    ]);
  });
});
