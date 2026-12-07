/**
 * "Show more / Show less" rules of the Plugins page, matching the reference:
 * Vercel Connect opens with 53 rows and adds 24 per click ("Show 24 more of
 * <hidden>", the last click "Show 23 more"); Marketplace and MCP open with 6
 * rows and show all the rest at once. "Show less" goes back to the initial
 * rows. Pure functions only, so they are unit tested.
 */

export type MoreStyle = "hidden" | "total" | "plain";

export type PagedSectionKind = "integration" | "marketplace" | "mcp";

export interface SectionConfig {
  readonly initial: number;
  readonly step: number | "all";
  readonly style: MoreStyle;
}

export const SECTION_CONFIG = {
  integration: { initial: 53, step: 24, style: "hidden" },
  marketplace: { initial: 6, step: "all", style: "plain" },
  mcp: { initial: 6, step: "all", style: "total" },
} as const satisfies Record<PagedSectionKind, SectionConfig>;

/** Largest page `GET /api/plugins/catalog` serves. */
export const MAX_PAGE_LIMIT = 100;

/** Rows visible after one "Show more" click; never more than `total`. */
export function visibleAfterMore(
  visible: number,
  total: number,
  step: number | "all",
): number {
  if (step === "all") {
    return total;
  }
  return Math.min(total, visible + step);
}

/** The "Show more" label, or null when every row is already visible. */
export function moreLabel(
  style: MoreStyle,
  visible: number,
  total: number,
  step: number,
): string | null {
  const remaining = total - visible;
  if (remaining <= 0) {
    return null;
  }
  switch (style) {
    case "hidden":
      return remaining > step
        ? `Show ${step} more of ${remaining}`
        : `Show ${remaining} more`;
    case "total":
      return `Show ${remaining} more of ${total}`;
    case "plain":
      return `Show ${remaining} more`;
  }
}

/** `moreLabel` with a section's config ("all" steps cover the remainder). */
export function sectionMoreLabel(
  config: SectionConfig,
  visible: number,
  total: number,
): string | null {
  const step =
    config.step === "all" ? Math.max(0, total - visible) : config.step;
  return moreLabel(config.style, visible, total, step);
}

/** Rows visible after "Show less": the section's initial rows. */
export function lessVisible(initial: number): number {
  return initial;
}

export function canShowLess(visible: number, initial: number): boolean {
  return visible > initial;
}

/** How many rows a section shows (and the server loads) at first. */
export function initialRowsFor(kind: PagedSectionKind): number {
  return SECTION_CONFIG[kind].initial;
}

/** Appends `page` to `existing`, skipping ids already present. */
export function mergePage<T extends { id: string }>(
  existing: T[],
  page: readonly T[],
): T[] {
  const seen = new Set(existing.map((entry) => entry.id));
  const added: T[] = [];
  for (const entry of page) {
    if (!seen.has(entry.id)) {
      seen.add(entry.id);
      added.push(entry);
    }
  }
  return added.length === 0 ? existing : [...existing, ...added];
}

/**
 * The next catalog page to request so that `target` rows are loaded, or null
 * when the loaded rows already cover it. Pages are capped at the API limit,
 * so a caller loops until this returns null.
 */
export function missingPage(
  loaded: number,
  target: number,
): { offset: number; limit: number } | null {
  if (loaded >= target) {
    return null;
  }
  return { offset: loaded, limit: Math.min(MAX_PAGE_LIMIT, target - loaded) };
}
