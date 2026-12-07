import { describe, expect, it } from "vitest";
import { describeChange, loadNotes, type Note, requestText } from "../notes";

const note: Note = {
  id: "1",
  loc: "src/App.tsx:7:6",
  index: 0,
  tag: "h1",
  text: "Hello",
  comment: "rename it",
};

describe("requestText", () => {
  it("joins what was typed with each comment", () => {
    expect(requestText(" Also this ", [note], true)).toBe(
      'Also this\nIn src/App.tsx, line 7, the <h1> element that shows "Hello": rename it',
    );
  });

  it("drops the line number when saved edits shifted the lines", () => {
    expect(requestText("", [note], false)).toBe(
      'In src/App.tsx, the <h1> element that shows "Hello": rename it',
    );
  });

  it("is empty with nothing to say", () => {
    expect(requestText("  ", [], true)).toBe("");
  });
});

describe("notes", () => {
  it("describes a pending edit", () => {
    expect(
      describeChange({
        kind: "style",
        loc: note.loc,
        property: "fontSize",
        value: "48px",
      }),
    ).toBe("App.tsx:7 fontSize → 48px");
  });

  it("ignores stored notes that are not notes", () => {
    const storage = { getItem: () => '[{"loc":"../x"}]' } as never;
    expect(loadNotes("c", storage)).toEqual([]);
  });
});
