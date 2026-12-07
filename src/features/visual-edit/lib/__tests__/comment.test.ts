import { describe, expect, it } from "vitest";
import { commentMessage } from "../comment";

describe("commentMessage", () => {
  const loc = "src/App.tsx:7:6";

  it("names the file, line, tag and text", () => {
    expect(
      commentMessage({ loc, tag: "p", text: "Hello\n  there" }, " bigger "),
    ).toBe(
      'In src/App.tsx, line 7, the <p> element that shows "Hello there": bigger',
    );
  });

  it("leaves out missing text and shortens long text", () => {
    expect(commentMessage({ loc, tag: "div", text: null }, "red")).toBe(
      "In src/App.tsx, line 7, the <div> element: red",
    );
    const long = commentMessage({ loc, tag: "p", text: "a".repeat(500) }, "x");
    expect(long.length).toBeLessThan(170);
  });
});
