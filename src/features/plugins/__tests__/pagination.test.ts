import { describe, expect, it } from "vitest";
import {
  canShowLess,
  initialRowsFor,
  lessVisible,
  MAX_PAGE_LIMIT,
  type MoreStyle,
  mergePage,
  missingPage,
  moreLabel,
  SECTION_CONFIG,
  type SectionConfig,
  sectionMoreLabel,
  visibleAfterMore,
} from "../lib/pagination";

const TOTALS = { integration: 1348, marketplace: 21, mcp: 16 } as const;

/** Clicks "Show more" until it disappears; returns the labels and clicks. */
function clickThrough(config: SectionConfig, total: number) {
  let visible = Math.min(config.initial, total);
  const labels: string[] = [];
  let clicks = 0;
  for (;;) {
    const label = sectionMoreLabel(config, visible, total);
    if (label === null) {
      break;
    }
    labels.push(label);
    const next = visibleAfterMore(visible, total, config.step);
    expect(next).toBeGreaterThan(visible);
    expect(next).toBeLessThanOrEqual(total);
    visible = next;
    clicks += 1;
    expect(clicks).toBeLessThan(10_000);
  }
  return { visible, labels, clicks };
}

describe("moreLabel", () => {
  it("Vercel Connect shows the hidden count, then the last remainder", () => {
    expect(moreLabel("hidden", 53, 1348, 24)).toBe("Show 24 more of 1295");
    expect(moreLabel("hidden", 77, 1348, 24)).toBe("Show 24 more of 1271");
    expect(moreLabel("hidden", 1325, 1348, 24)).toBe("Show 23 more");
    expect(moreLabel("hidden", 1348, 1348, 24)).toBeNull();
  });

  it("Marketplace shows the remaining count only", () => {
    expect(moreLabel("plain", 6, 21, 15)).toBe("Show 15 more");
    expect(moreLabel("plain", 21, 21, 15)).toBeNull();
  });

  it("MCP shows the remaining count of the total", () => {
    expect(moreLabel("total", 6, 16, 10)).toBe("Show 10 more of 16");
    expect(moreLabel("total", 16, 16, 10)).toBeNull();
  });

  it("is null when nothing remains, whatever the style", () => {
    const styles: MoreStyle[] = ["hidden", "total", "plain"];
    for (const style of styles) {
      expect(moreLabel(style, 5, 5, 24)).toBeNull();
      expect(moreLabel(style, 7, 5, 24)).toBeNull();
      expect(moreLabel(style, 0, 0, 24)).toBeNull();
    }
  });

  it("hidden style with exactly one step left reads without 'of'", () => {
    expect(moreLabel("hidden", 76, 100, 24)).toBe("Show 24 more");
  });
});

describe("sectionMoreLabel", () => {
  it("uses each section's config", () => {
    expect(
      sectionMoreLabel(SECTION_CONFIG.integration, 53, TOTALS.integration),
    ).toBe("Show 24 more of 1295");
    expect(
      sectionMoreLabel(SECTION_CONFIG.marketplace, 6, TOTALS.marketplace),
    ).toBe("Show 15 more");
    expect(sectionMoreLabel(SECTION_CONFIG.mcp, 6, TOTALS.mcp)).toBe(
      "Show 10 more of 16",
    );
  });
});

describe("visibleAfterMore", () => {
  it("steps Vercel Connect 53 -> 77 -> ... -> 1348 in exactly 54 clicks", () => {
    let visible = 53;
    const seen = [visible];
    let clicks = 0;
    while (visible < 1348) {
      visible = visibleAfterMore(visible, 1348, 24);
      seen.push(visible);
      clicks += 1;
    }
    expect(clicks).toBe(54);
    expect(seen[1]).toBe(77);
    expect(seen.at(-2)).toBe(1325);
    expect(seen.at(-1)).toBe(1348);
  });

  it('"all" jumps to the total', () => {
    expect(visibleAfterMore(6, 21, "all")).toBe(21);
    expect(visibleAfterMore(6, 16, "all")).toBe(16);
  });

  it("never exceeds the total", () => {
    for (let visible = 0; visible <= 60; visible += 1) {
      for (const step of [1, 7, 24, 100, "all"] as const) {
        expect(visibleAfterMore(visible, 50, step)).toBeLessThanOrEqual(50);
      }
    }
    expect(visibleAfterMore(1325, 1348, 24)).toBe(1348);
    expect(visibleAfterMore(1348, 1348, 24)).toBe(1348);
  });
});

describe("Show less", () => {
  it("lessVisible returns the initial count", () => {
    expect(lessVisible(53)).toBe(53);
    expect(lessVisible(6)).toBe(6);
  });

  it("canShowLess only once more than the initial rows are visible", () => {
    expect(canShowLess(53, 53)).toBe(false);
    expect(canShowLess(40, 53)).toBe(false);
    expect(canShowLess(77, 53)).toBe(true);
    expect(canShowLess(1348, 53)).toBe(true);
    expect(canShowLess(6, 6)).toBe(false);
    expect(canShowLess(21, 6)).toBe(true);
  });
});

describe("click-through simulation", () => {
  it("Vercel Connect: 54 clicks with the reference labels, ending at 1348", () => {
    const { visible, labels, clicks } = clickThrough(
      SECTION_CONFIG.integration,
      TOTALS.integration,
    );
    expect(clicks).toBe(54);
    expect(labels[0]).toBe("Show 24 more of 1295");
    expect(labels[1]).toBe("Show 24 more of 1271");
    expect(labels.at(-2)).toBe("Show 24 more of 47");
    expect(labels.at(-1)).toBe("Show 23 more");
    expect(visible).toBe(1348);
    expect(sectionMoreLabel(SECTION_CONFIG.integration, visible, 1348)).toBe(
      null,
    );
  });

  it("Marketplace: one click from 6 to 21", () => {
    const { visible, labels, clicks } = clickThrough(
      SECTION_CONFIG.marketplace,
      TOTALS.marketplace,
    );
    expect(labels).toEqual(["Show 15 more"]);
    expect(clicks).toBe(1);
    expect(visible).toBe(21);
  });

  it("MCP: one click from 6 to 16", () => {
    const { visible, labels, clicks } = clickThrough(
      SECTION_CONFIG.mcp,
      TOTALS.mcp,
    );
    expect(labels).toEqual(["Show 10 more of 16"]);
    expect(clicks).toBe(1);
    expect(visible).toBe(16);
  });

  it("a section smaller than its initial rows shows no button", () => {
    const { visible, clicks } = clickThrough(SECTION_CONFIG.integration, 10);
    expect(clicks).toBe(0);
    expect(visible).toBe(10);
  });
});

describe("SECTION_CONFIG", () => {
  it("matches the reference page", () => {
    expect(SECTION_CONFIG).toEqual({
      integration: { initial: 53, step: 24, style: "hidden" },
      marketplace: { initial: 6, step: "all", style: "plain" },
      mcp: { initial: 6, step: "all", style: "total" },
    });
  });
});

describe("initialRowsFor", () => {
  it("returns each section's initial row count", () => {
    expect(initialRowsFor("integration")).toBe(53);
    expect(initialRowsFor("marketplace")).toBe(6);
    expect(initialRowsFor("mcp")).toBe(6);
  });
});

describe("mergePage", () => {
  const e = (id: string) => ({ id, name: id.toUpperCase() });

  it("appends a page in order", () => {
    expect(mergePage([e("a"), e("b")], [e("c"), e("d")])).toEqual([
      e("a"),
      e("b"),
      e("c"),
      e("d"),
    ]);
  });

  it("skips entries already loaded, keeping the first copy", () => {
    const first = { id: "b", name: "first" };
    const merged = mergePage(
      [e("a"), first],
      [{ id: "b", name: "second" }, e("c")],
    );
    expect(merged.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(merged[1]).toBe(first);
  });

  it("drops duplicates inside the page itself", () => {
    expect(mergePage([], [e("a"), e("a"), e("b")]).map((x) => x.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("returns the same array when nothing is new", () => {
    const existing = [e("a")];
    expect(mergePage(existing, [e("a")])).toBe(existing);
    expect(mergePage(existing, [])).toBe(existing);
  });
});

describe("missingPage", () => {
  it("is null when the cache already covers the target", () => {
    expect(missingPage(77, 77)).toBeNull();
    expect(missingPage(100, 77)).toBeNull();
  });

  it("asks only for what is missing", () => {
    expect(missingPage(53, 77)).toEqual({ offset: 53, limit: 24 });
    expect(missingPage(6, 21)).toEqual({ offset: 6, limit: 15 });
  });

  it("caps the page at the API limit", () => {
    expect(missingPage(0, 1000)).toEqual({ offset: 0, limit: MAX_PAGE_LIMIT });
    expect(MAX_PAGE_LIMIT).toBe(100);
  });
});
