import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { tagJsx } from "../../../../docker/sandbox/hpt-loc.mjs";

const tag = (code: string) => tagJsx(code, "src/App.tsx", parse);

describe("tagJsx", () => {
  it("tags intrinsic elements only", () => {
    const out = tag("const A = () => <div><Card /><motion.p /><br/></div>;");
    expect(out).toContain('<div data-hpt-loc="src/App.tsx:1:16">');
    expect(out).toContain('<br data-hpt-loc="src/App.tsx:1:41"/>');
    expect(out).toContain("<Card />");
    expect(out).toContain("<motion.p />");
  });

  it("wins over an author attribute and a spread", () => {
    const out = tag('const A = (p) => <p data-hpt-loc="x" {...p}>a</p>;');
    expect(out).toContain('{...p} data-hpt-loc="src/App.tsx:1:17">');
  });

  it("leaves unparsable code unchanged", () => {
    expect(tag("const = <")).toBe("const = <");
  });
});
