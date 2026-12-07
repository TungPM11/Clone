import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURE_DIR } from "../catalog";
import { MAX_SVG_CHARS, sanitizeSvg } from "../svg";

const wrap = (inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${inner}</svg>`;

const clean = (input: string): string => {
  const out = sanitizeSvg(input);
  expect(out).not.toBeNull();
  return out as string;
};

describe("sanitizeSvg", () => {
  it("removes script elements and event-handler attributes", () => {
    const out = clean(
      wrap(
        `<script>alert(1)</script><SCRIPT type="x">if(a<b){}</SCRIPT><path d="M0 0" onclick="x()" OnLoad = "y()" on
click='z()'/><g onmouseover="a"><circle r="1"/></g>`,
      ),
    );
    expect(out).not.toMatch(/script/i);
    expect(out).not.toMatch(/\son/i);
    expect(out).toContain('<path d="M0 0"/>');
    expect(out).toContain('<g><circle r="1"/></g>');
  });

  it("removes foreignObject", () => {
    const out = clean(
      wrap(
        `<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><b>hi</b></div></foreignObject><FOREIGNOBJECT/><path d="M1 1"/>`,
      ),
    );
    expect(out).not.toMatch(/foreignobject|div/i);
    expect(out).toContain('<path d="M1 1"/>');
  });

  it("removes external href and xlink:href but keeps fragment references (#id)", () => {
    const out = clean(
      wrap(
        `<defs><path id="a" d="M0 0"/></defs><use href="#a"/><use xlink:href="#a"/><use href="http://evil.test/x.svg#a"/><use xlink:href="//evil.test/x.svg#a"/><use href="https://evil.test/a"/><image href="http://evil.test/i.png"/><a href="https://evil.test"><path d="M2 2"/></a>`,
      ),
    );
    expect(out).toContain('<use href="#a"/>');
    expect(out).toContain('<use xlink:href="#a"/>');
    expect(out).not.toMatch(/evil|<image|<a[ >]/i);
    expect(out).toContain('<path d="M2 2"/>');
  });

  it("removes @import and url(http...) in style but keeps @media rules", () => {
    const out = clean(
      wrap(
        `<style>@import url(http://evil.test/a.css);@import "//evil.test/b.css";path{fill:#000;background:url(http://evil.test/x)}rect{fill:url(//evil.test/y)}circle{fill:url(#g)}@media (max-width:-1px){path{fill:#fff}}</style><path style="fill:url(https://evil.test);stroke:red" d="M0 0" fill="url(#g)"/><rect fill="url(javascript:1)"/>`,
      ),
    );
    expect(out).not.toMatch(/evil|@import|javascript/i);
    expect(out).toContain("path{fill:#000}");
    expect(out).toContain("circle{fill:url(#g)}");
    expect(out).toContain("@media (max-width:-1px){path{fill:#fff}}");
    expect(out).toContain('style="stroke:red"');
    expect(out).toContain('fill="url(#g)"');
  });

  it("rejects javascript: URLs", () => {
    const out = clean(
      wrap(
        `<a href="javascript:alert(1)"><path d="M0 0"/></a><a href=" JaVa&#x09;Script:alert(1)"><path d="M1 1"/></a><use href="javascript:alert(1)"/><path fill="data:text/html,x" d="M3 3"/><path style="fill:red;behavior:url(#x);width:expression(alert(1))"/>`,
      ),
    );
    expect(out).not.toMatch(/javascript|script:|data:|expression/i);
  });

  it("returns null for non-SVG input, unclosed tags and oversize input", () => {
    expect(sanitizeSvg("")).toBeNull();
    expect(sanitizeSvg("   ")).toBeNull();
    expect(sanitizeSvg("hello")).toBeNull();
    expect(sanitizeSvg("<html><body></body></html>")).toBeNull();
    expect(sanitizeSvg("<svg><path d='M0 0'></svg>")).toBeNull();
    expect(sanitizeSvg("<svg><g></svg></g>")).toBeNull();
    expect(sanitizeSvg("<svg")).toBeNull();
    expect(sanitizeSvg('<svg viewBox="0 0 1 1>')).toBeNull();
    expect(sanitizeSvg("<svg></svg><svg></svg>")).toBeNull();
    expect(sanitizeSvg("<svg></svg>trailing")).toBeNull();
  });

  it("returns null above the cap (MAX_SVG_CHARS = 128 000)", () => {
    expect(MAX_SVG_CHARS).toBe(128_000);
    const sized = (total: number) => {
      const empty = wrap(`<path d=""/>`);
      return wrap(`<path d="${"M".repeat(total - empty.length)}"/>`);
    };
    expect(sized(128_000)).toHaveLength(128_000);
    expect(sanitizeSvg(sized(128_000))).not.toBeNull();
    expect(sized(128_001)).toHaveLength(128_001);
    expect(sanitizeSvg(sized(128_001))).toBeNull();
  });

  it("accepts an xml declaration and a simple DOCTYPE, dropping them", () => {
    const svg = wrap('<path d="M0 0"/>');
    expect(
      sanitizeSvg(`<?xml version="1.0" encoding="UTF-8"?>
${svg}`),
    ).toBe(svg);
    expect(
      sanitizeSvg(
        `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">${svg}`,
      ),
    ).toBe(svg);
  });

  it("rejects DOCTYPE with internal subset, entities and other processing instructions", () => {
    const open = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    expect(sanitizeSvg(`<!DOCTYPE svg [<!ENTITY x "y">]>${open}`)).toBeNull();
    expect(sanitizeSvg(`<!DOCTYPE svg [ ]>${open}`)).toBeNull();
    expect(sanitizeSvg(`<!DOCTYPE svg><!ENTITY a "b">${open}`)).toBeNull();
    expect(sanitizeSvg(wrap('<!ENTITY a "b">'))).toBeNull();
    expect(sanitizeSvg(`<?php echo 1 ?>${open}`)).toBeNull();
    expect(sanitizeSvg(`<?xml-stylesheet href="a.css"?>${open}`)).toBeNull();
    expect(sanitizeSvg(wrap("<?xml version='1.0'?>"))).toBeNull();
    expect(sanitizeSvg(wrap("<!DOCTYPE svg>"))).toBeNull();
    expect(sanitizeSvg(`${open}<?xml version="1.0"?>`)).toBeNull();
  });

  it("unwraps CDATA inside style and rebuilds the CSS", () => {
    const out = clean(
      wrap(
        "<style><![CDATA[ .a { fill : red } @import url(http://evil.test/x.css); .b{fill:url(http://evil.test)} ]]></style>",
      ),
    );
    expect(out).toBe(wrap("<style>.a{fill:red}</style>"));
    expect(sanitizeSvg(out)).toBe(out);
  });

  it("drops comments and CDATA, handles odd tags and values", () => {
    const out = clean(
      wrap(
        `<!-- hi --><![CDATA[<script>x</script>]]><SVG><path d="M0 0"/></SVG><PATH D="M5 5" Fill="red"/><path d="a>b" data-x="1" id='q'/><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient>`,
      ),
    );
    expect(out).not.toMatch(/<!--|CDATA|<script|<SVG|data-x/);
    expect(out).toContain('<path d="M5 5" fill="red"/>');
    expect(out).toContain('<path d="a&gt;b" id="q"/>');
    expect(out).toContain('<linearGradient id="g">');
  });

  it("drops nested svg and unknown elements with their subtree", () => {
    const out = clean(
      wrap(
        `<svg onload="x()"><path d="M9 9"/></svg><iframe src="x"><path d="M8 8"/></iframe><set attributeName="href" to="javascript:1"/><animate href="#a"/><path d="M1 1"/>`,
      ),
    );
    expect(out).toBe(wrap('<path d="M1 1"/>'));
  });

  it("is idempotent", () => {
    const samples = [
      `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd"><svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[a{fill:red}]]></style></svg>`,
      wrap(
        `<path d="M0 0" onclick="x"/><a href="#a"><g><text>a &amp; b &lt; c</text></g></a>`,
      ),
      wrap(
        `<style>path{fill:#000}@media (max-width:-1px){path{fill:#fff}}</style><path d="a>b" style="fill:red; stroke : blue"/>`,
      ),
      wrap(`<use xlink:href="#a"/><use href="http://x"/><defs/><G/><!-- c -->`),
      wrap(`<text>a &#60; b &amp;amp; &foo; "q"</text>`),
      readFileSync(
        join(FIXTURE_DIR, "logos/connector/github.light.svg"),
        "utf8",
      ),
      readFileSync(
        join(FIXTURE_DIR, "logos/integration/slack.dark.svg"),
        "utf8",
      ),
    ];
    for (const sample of samples) {
      const once = clean(sample);
      expect(sanitizeSvg(once)).toBe(once);
    }
  });

  it("keeps a valid logo byte-for-byte equivalent in shape", () => {
    for (const file of [
      "logos/integration/slack.light.svg",
      "logos/integration/slack.dark.svg",
      "logos/connector/github.light.svg",
      "logos/connector/github.dark.svg",
    ]) {
      const source = readFileSync(join(FIXTURE_DIR, file), "utf8");
      expect(sanitizeSvg(source)).toBe(source);
    }
  });
});
