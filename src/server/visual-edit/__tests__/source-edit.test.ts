import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { editProject, inspectElement, themeCss } from "../source-edit";

const app = (content: string) => [{ path: "src/App.tsx", content }];

/** The loc of the first `<tag` in the code, as the build would tag it. */
function loc(code: string, tag: string, path = "src/App.tsx") {
  const before = code.slice(0, code.indexOf(`<${tag}`)).split("\n");
  return `${path}:${before.length}:${before.at(-1)?.length}`;
}

function edited(files: { path: string; content: string }[], changes: never) {
  const result = editProject(files, changes);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.files;
}

const PAGE = `export default function App() {
  return (
    <main className="p-4">
      <h1 className="text-xl">Hello</h1>
      <p>World</p>
    </main>
  );
}
`;

describe("editProject", () => {
  it("changes only the className value", () => {
    const out = edited(app(PAGE), [
      {
        kind: "style",
        loc: loc(PAGE, "h1"),
        property: "fontSize",
        value: "17px",
      },
    ] as never);
    expect(out.get("src/App.tsx")).toBe(PAGE.replace("text-xl", "text-[17px]"));
  });

  it("adds a className when there is none", () => {
    const out = edited(app(PAGE), [
      {
        kind: "style",
        loc: loc(PAGE, "p>"),
        property: "color",
        value: "#000000",
      },
    ] as never);
    expect(out.get("src/App.tsx")).toContain(
      '<p className="text-[#000000]">World</p>',
    );
  });

  it("finds the element after Vietnamese text, emoji and CRLF", () => {
    const code = PAGE.replace("Hello", "Xin chào 👋").replaceAll("\n", "\r\n");
    const out = edited(app(code), [
      { kind: "text", loc: loc(code, "p>"), value: "Mới", original: "World" },
    ] as never);
    expect(out.get("src/App.tsx")).toBe(code.replace("World", "Mới"));
  });

  it("wraps text that JSX would read as syntax", () => {
    const out = edited(app(PAGE), [
      { kind: "text", loc: loc(PAGE, "p>"), value: "a < b", original: "World" },
    ] as never);
    expect(out.get("src/App.tsx")).toContain('<p>{"a < b"}</p>');
  });

  it("edits data text found in exactly one literal", () => {
    const code =
      'import { items } from "./data";\nconst A = () => <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>;';
    const files = [
      ...app(code),
      { path: "src/data.ts", content: 'export const items = ["One", "Two"];' },
    ];
    const target = loc(code, "li");
    expect(inspectElement(files, target, "One").text).toBe(true);
    const out = edited(files, [
      { kind: "text", loc: target, value: "Uno", original: "One" },
    ] as never);
    expect(out.get("src/data.ts")).toBe('export const items = ["Uno", "Two"];');

    const twice = [
      ...app(code),
      { path: "src/data.ts", content: 'export const items = ["One", "One"];' },
    ];
    expect(inspectElement(twice, target, "One").text).toBe(false);
    expect(inspectElement(files, target, "Missing").text).toBe(false);
    expect(
      editProject(twice, [
        { kind: "text", loc: target, value: "x", original: "One" },
      ]).ok,
    ).toBe(false);
  });

  it("locks computed class names and inline styles", () => {
    const code =
      'const A = () => <div><p className={clsx("a")}>x</p><b style={{ color: "red" }}>y</b></div>;';
    const computed = inspectElement(app(code), loc(code, "p "), "x");
    expect(computed.locked).toContain("fontSize");
    const styled = inspectElement(app(code), loc(code, "b "), "y").locked;
    expect(styled).toContain("color");
    expect(styled).not.toContain("fontSize");
    expect(
      editProject(app(code), [
        {
          kind: "style",
          loc: loc(code, "p "),
          property: "fontSize",
          value: "1px",
        },
      ]).ok,
    ).toBe(false);
  });

  it("does not remove a component's root", () => {
    const code = "const A = () => <div/>;";
    expect(inspectElement(app(code), loc(code, "div"), null).deletable).toBe(
      false,
    );
  });

  it("removes a parent together with edits to its child", () => {
    const code =
      'const A = () => <main><section><p className="a">x</p></section></main>;';
    const out = edited(app(code), [
      { kind: "delete", loc: loc(code, "section") },
      {
        kind: "style",
        loc: loc(code, "p "),
        property: "color",
        value: "#000000",
      },
    ] as never);
    const content = out.get("src/App.tsx") ?? "";
    expect(content).toBe("const A = () => <main></main>;");
    expect(() =>
      parse(content, { sourceType: "module", plugins: ["jsx"] }),
    ).not.toThrow();
  });

  it("reports a location with no element", () => {
    expect(inspectElement(app(PAGE), "src/App.tsx:99:0", null).found).toBe(
      false,
    );
    expect(
      editProject(app(PAGE), [{ kind: "delete", loc: "src/App.tsx:99:0" }]).ok,
    ).toBe(false);
  });
});

describe("themeCss", () => {
  it("keeps other variables and overrides repeated ones", () => {
    const first = themeCss("", [
      { name: "--spacing", value: "0.3rem" },
      { name: "--color-red-500", value: "#ff0000" },
    ]);
    const next = themeCss(first, [{ name: "--spacing", value: "0.2rem" }]);
    expect(next).toContain("--spacing: 0.2rem;");
    expect(next).toContain("--color-red-500: #ff0000;");
    expect(next).not.toContain("0.3rem");
  });
});

describe("edits that must not damage the code", () => {
  const card = (tag: string) => `<${tag}>{title}</${tag}>`;
  const page = `import { title } from "./data";
export default function App() {
  return (
    <main>
      ${card("h1")}
      ${card("p")}
    </main>
  );
}
`;
  const files = [
    ...app(page),
    { path: "src/data.ts", content: 'export const title = "Old";\n' },
  ];

  it("writes one literal once when two elements show it", () => {
    const change = (tag: string, value: string) => ({
      kind: "text",
      loc: loc(page, tag),
      original: "Old",
      value,
    });
    const out = edited(files, [
      change("h1", "A much longer title"),
      change("p", "New"),
    ] as never);
    expect(out.get("src/data.ts")).toBe('export const title = "New";\n');
  });

  it("does not treat an object key as the text", () => {
    const keyed = [
      ...app(page),
      { path: "src/data.ts", content: 'export const map = { "Old": 1 };\n' },
    ];
    expect(inspectElement(keyed, loc(page, "h1"), "Old").text).toBe(false);
  });

  it("keeps hand-written CSS in the theme file", () => {
    const hand = ".card { color: red; }\n";
    const first = themeCss(hand, [{ name: "--spacing", value: "1rem" }]);
    const next = themeCss(first, [{ name: "--spacing", value: "2rem" }]);
    expect(next.startsWith(hand)).toBe(true);
    expect(next).toContain("--spacing: 2rem;");
    expect(next).not.toContain("1rem");
    expect(next.match(/:root/g)).toHaveLength(1);
  });
});

describe("moving an element", () => {
  const list = `export default function App() {
  return (
    <main>
      <h1>One</h1>
      {/* note */}
      {extra}
      <p className="a">Two</p>
      <section>
        <b>x</b>
        <i>y</i>
      </section>
    </main>
  );
}
`;
  const move = (tag: string, target: string, position: "before" | "after") => ({
    kind: "move",
    loc: loc(list, tag),
    target: loc(list, target),
    position,
  });
  const order = (code: string) =>
    [...code.matchAll(/<(h1|p|section|b|i)\b|\{extra\}/g)].map(
      (match) => match[1] ?? "extra",
    );
  const run = (changes: unknown[]) =>
    edited(app(list), changes as never).get("src/App.tsx") ?? "";

  it("reorders siblings and keeps what sits between them in order", () => {
    const out = run([move("p ", "h1", "before")]);
    expect(order(out)).toEqual(["p", "h1", "extra", "section", "b", "i"]);
    expect(out).toContain("{/* note */}");
    expect(order(run([move("h1", "p ", "after")]))).toEqual([
      "extra",
      "p",
      "h1",
      "section",
      "b",
      "i",
    ]);
  });

  it("carries other edits along, at any depth", () => {
    const out = run([
      move("i>", "b>", "before"),
      move("section", "h1", "before"),
      {
        kind: "style",
        loc: loc(list, "p "),
        property: "color",
        value: "#000000",
      },
      move("p ", "section", "before"),
    ]);
    expect(order(out)).toEqual(["p", "section", "i", "b", "h1", "extra"]);
    expect(out).toContain('<p className="a text-[#000000]">Two</p>');
  });

  it("refuses elements that are not siblings", () => {
    const result = editProject(app(list), [
      move("b>", "h1", "before"),
    ] as never);
    expect(result.ok).toBe(false);
  });

  it("lists the siblings an element may move next to", () => {
    expect(inspectElement(app(list), loc(list, "b>"), null).siblings).toEqual([
      loc(list, "i>"),
    ]);
  });
});
