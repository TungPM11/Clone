import { describe, expect, it } from "vitest";
import { loadNotes, type Note, saveNotes } from "../notes";

const note: Note = {
  id: "1",
  loc: "src/App.tsx:7:6",
  index: 0,
  tag: "h1",
  text: "Hello",
  comment: "rename it",
};

describe("notes", () => {
  it("keeps notes per chat and forgets an empty list", () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    } as never;
    saveNotes("c", [note], storage);
    expect(loadNotes("c", storage)).toEqual([note]);
    saveNotes("c", [], storage);
    expect(data.size).toBe(0);
  });

  it("ignores stored notes that are not notes", () => {
    const storage = { getItem: () => '[{"loc":"../x"}]' } as never;
    expect(loadNotes("c", storage)).toEqual([]);
  });
});
