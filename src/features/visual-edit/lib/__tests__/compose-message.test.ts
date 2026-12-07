import { describe, expect, it } from "vitest";
import { composeMessage } from "../compose-message";
import { mergeDone, toDone } from "../describe-change";

const loc = "src/App.tsx:7:6";
const note = {
  id: "1",
  loc,
  index: 0,
  tag: "h1",
  text: "Nguyen Minh Anh",
  comment: "Đổi tên",
};
const size = (value: string) =>
  toDone({ kind: "style", loc, property: "fontSize", value }, [
    { loc, index: 0, tag: "h1", children: [] },
  ]);

describe("message with design edits", () => {
  it("keeps typed text as it is when nothing waits", () => {
    expect(composeMessage("hi", [], [])).toBe("hi");
  });

  it("asks for comments and reports saved edits apart", () => {
    const message = composeMessage("", [note], [size("24px")]);
    expect(message.startsWith("Please make these changes:")).toBe(true);
    expect(message).toContain(`1. <h1> at ${loc} "Nguyen Minh Anh": Đổi tên`);
    expect(message).toContain("do not redo");
    expect(message).toContain(`- <h1> at ${loc}: Font size → 24px`);
  });

  it("keeps only the latest edit of one property", () => {
    expect(mergeDone([size("24px")], [size("30px")])).toEqual([size("30px")]);
  });
});
