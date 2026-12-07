import { describe, expect, it } from "vitest";
import { addChange, emptyState, removeChange, undo } from "../changes";
import { describeChange } from "../describe-change";

const loc = "src/App.tsx:7:6";
const size = {
  kind: "style",
  loc,
  property: "fontSize",
  value: "24px",
} as const;

describe("design edit list", () => {
  it("describes an edit in words", () => {
    expect(describeChange(size)).toBe("Font size → 24px");
    expect(describeChange({ kind: "delete", loc })).toBe("Deleted");
    expect(
      describeChange({ kind: "theme", name: "--spacing", value: "1rem" }),
    ).toBe("spacing → 1rem");
  });

  it("removes one edit, which undo brings back", () => {
    const two = addChange(addChange(emptyState(), size), {
      kind: "delete",
      loc,
    });
    const one = removeChange(two, 0);
    expect(one.changes).toEqual([{ kind: "delete", loc }]);
    expect(undo(one).changes).toEqual(two.changes);
  });
});
