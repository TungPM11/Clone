import { describe, expect, it } from "vitest";
import type { Change } from "@/lib/visual-edit/protocol";
import {
  addChange,
  emptyState,
  loadState,
  rebase,
  redo,
  saveState,
  undo,
} from "../changes";

const size = (value: string, path = "src/App.tsx"): Change => ({
  kind: "style",
  loc: `${path}:1:0`,
  property: "fontSize",
  value,
});

function memory(initial?: string): Storage {
  const data = new Map<string, string>();
  if (initial !== undefined) {
    data.set("hpt-edit:c", initial);
  }
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  } as unknown as Storage;
}

describe("pending edits", () => {
  it("merges repeated changes and walks history", () => {
    let state = addChange(emptyState(), size("10px"));
    state = addChange(state, size("20px"));
    expect(state.changes).toEqual([size("20px")]);
    state = undo(state);
    expect(state.changes).toEqual([size("10px")]);
    expect(redo(state).changes).toEqual([size("20px")]);
    expect(addChange(state, size("30px")).future).toEqual([]);
  });

  it("drops only the edits of files that changed", () => {
    let state = emptyState({ "src/App.tsx": "a", "src/B.tsx": "b" });
    state = addChange(state, size("1px"));
    state = addChange(state, size("2px", "src/B.tsx"));
    const result = rebase(state, { "src/App.tsx": "a", "src/B.tsx": "new" });
    expect(result.staleFiles).toEqual(["src/B.tsx"]);
    expect(result.state.changes).toEqual([size("1px")]);
  });

  it("round-trips through storage and survives bad storage", () => {
    const storage = memory();
    saveState("c", addChange(emptyState(), size("1px")), storage);
    expect(loadState("c", storage)?.changes).toEqual([size("1px")]);
    expect(loadState("c", memory("{oops"))).toBeNull();
    expect(loadState("c", memory('{"changes":[{"kind":"x"}]}'))).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Storage;
    expect(loadState("c", broken)).toBeNull();
    expect(() =>
      saveState("c", addChange(emptyState(), size("1px")), broken),
    ).not.toThrow();
  });
});
