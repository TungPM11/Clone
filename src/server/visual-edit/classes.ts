import { BOX_SIDES, type EditProperty } from "@/lib/visual-edit/properties";

/**
 * Replaces the Tailwind classes of one property with the class for the new
 * value. A change applies at every width and colour scheme, so responsive and
 * `dark:` variants of the property go; state variants (`hover:` …) stay.
 */

const PALETTE =
  "(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}|white|black|transparent|current|inherit|\\[(?:#|rgb|hsl|oklch|lab)[^\\]]*\\]|(?:background|foreground|primary|secondary|muted|accent|card|border)(?:-foreground)?)(?:\\/[\\w.\\[\\]%]+)?";
const LENGTH = "\\[-?[\\d.]+(?:px|rem|em|%|vh|vw)?\\]";

const re = (source: string) => new RegExp(`^(?:${source})$`);

const GROUPS: Partial<Record<EditProperty, RegExp>> = {
  fontFamily: re("font-(?:sans|serif|mono)"),
  fontSize: re(
    `text-(?:xs|sm|base|lg|[2-9]?xl|${LENGTH})(?:\\/[\\w.\\[\\]]+)?`,
  ),
  fontWeight: re(
    "font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\\[\\d+\\])",
  ),
  fontStyle: re("italic|not-italic"),
  lineHeight: re("leading-.+"),
  letterSpacing: re("-?tracking-.+"),
  textAlign: re("text-(?:left|center|right|justify|start|end)"),
  textTransform: re("uppercase|lowercase|capitalize|normal-case"),
  textDecoration: re("underline|line-through|overline|no-underline"),
  color: re(`text-${PALETTE}`),
  backgroundColor: re(
    `bg-${PALETTE}|bg-(?:linear|gradient|radial|conic)(?:-.+)?|(?:from|via|to)-(?:${PALETTE}|\\d+%)`,
  ),
  display: re(
    "block|inline|inline-block|flex|inline-flex|grid|inline-grid|hidden|contents|table|flow-root",
  ),
  width: re("w-.+"),
  height: re("h-.+"),
  borderColor: re(`border-${PALETTE}`),
  borderStyle: re("border-(?:solid|dashed|dotted|double|none)"),
  borderWidth: re(`border(?:-[xytrblse])?(?:-(?:\\d+|${LENGTH}))?`),
  opacity: re("opacity-.+"),
  borderRadius: re("rounded(?:-.+)?"),
  boxShadow: re("shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner|none))?"),
};

const WEIGHTS: Record<string, string> = {
  "100": "thin",
  "200": "extralight",
  "300": "light",
  "400": "normal",
  "500": "medium",
  "600": "semibold",
  "700": "bold",
  "800": "extrabold",
  "900": "black",
};

function classFor(property: EditProperty, value: string): string {
  switch (property) {
    case "fontFamily":
      return `font-${value}`;
    case "fontSize":
    case "color":
      return `text-[${value}]`;
    case "fontWeight":
      return `font-${WEIGHTS[value]}`;
    case "fontStyle":
      return value === "italic" ? "italic" : "not-italic";
    case "lineHeight":
      return `leading-[${value}]`;
    case "letterSpacing":
      return `tracking-[${value}]`;
    case "textAlign":
      return `text-${value}`;
    case "textTransform":
      return value === "none" ? "normal-case" : value;
    case "textDecoration":
      return value === "none" ? "no-underline" : value;
    case "backgroundColor":
      return value === "transparent" ? "bg-transparent" : `bg-[${value}]`;
    case "display":
      return value === "none" ? "hidden" : value;
    case "width":
    case "height": {
      const prefix = property === "width" ? "w" : "h";
      return value === "auto" ? `${prefix}-auto` : `${prefix}-[${value}]`;
    }
    case "borderColor":
    case "borderWidth":
      return `border-[${value}]`;
    case "borderStyle":
      return `border-${value}`;
    case "opacity":
      return `opacity-[${Number(value) / 100}]`;
    case "borderRadius":
      return `rounded-[${value}]`;
    case "boxShadow":
      return `shadow-${value}`;
    default: {
      const box = parseBoxProperty(property);
      return `${box?.kind}${box?.side}-[${value}]`;
    }
  }
}

function parseBoxProperty(property: EditProperty) {
  const match = /^(margin|padding)(Top|Right|Bottom|Left)$/.exec(property);
  if (!match) {
    return null;
  }
  return {
    kind: match[1] === "margin" ? "m" : "p",
    side: (match[2] as string).charAt(0).toLowerCase(),
  };
}

/** Splits `md:hover:text-sm` into its variants and the utility itself. */
function splitVariants(token: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i++) {
    const char = token[i];
    if (char === "[" || char === "(") {
      depth++;
    } else if (char === "]" || char === ")") {
      depth--;
    } else if (char === ":" && depth === 0) {
      parts.push(token.slice(start, i));
      start = i + 1;
    }
  }
  return { variants: parts, utility: token.slice(start) };
}

const WIDTH_VARIANT =
  /^(?:(?:max-)?(?:sm|md|lg|xl|2xl)|max-\[.+\]|min-\[.+\]|dark)$/;

const SIDE_NAMES = BOX_SIDES.map((side) => side.charAt(0).toLowerCase());
const COVERS: Record<string, string[]> = {
  "": SIDE_NAMES,
  x: ["l", "r"],
  y: ["t", "b"],
  t: ["t"],
  r: ["r"],
  b: ["b"],
  l: ["l"],
  s: ["l"],
  e: ["r"],
};

/**
 * What stays of one utility once `property` is taken out of it: nothing, the
 * utility itself, or (for shorthands) the sides it still has to set.
 */
function remainder(utility: string, property: EditProperty): string[] {
  const important = utility.startsWith("!") ? "!" : "";
  const bare = utility.slice(important.length);
  const box = parseBoxProperty(property);
  if (box) {
    const match = /^(-?)([mp])([xytrblse]?)-(.+)$/.exec(bare);
    if (!match || match[2] !== box.kind) {
      return [utility];
    }
    const [, sign, kind, side = "", amount] = match;
    const covered = COVERS[side] ?? [];
    if (!covered.includes(box.side)) {
      return [utility];
    }
    return covered
      .filter((other) => other !== box.side)
      .map((other) => `${important}${sign}${kind}${other}-${amount}`);
  }
  const size = /^size-(.+)$/.exec(bare);
  if (size && (property === "width" || property === "height")) {
    return [`${important}${property === "width" ? "h" : "w"}-${size[1]}`];
  }
  return GROUPS[property]?.test(bare) ? [] : [utility];
}

export function applyClass(
  className: string,
  property: EditProperty,
  value: string,
): string {
  const kept: string[] = [];
  for (const token of className.split(/\s+/).filter(Boolean)) {
    const { variants, utility } = splitVariants(token);
    if (!variants.every((variant) => WIDTH_VARIANT.test(variant))) {
      kept.push(token);
      continue;
    }
    const prefix = variants.map((variant) => `${variant}:`).join("");
    kept.push(...remainder(utility, property).map((rest) => prefix + rest));
  }
  kept.push(classFor(property, value));
  return kept.join(" ");
}
