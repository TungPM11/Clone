/**
 * The style properties the visual editor can change, with the only values it
 * accepts. Used by the app (fields, live preview) and the server (save).
 */

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;

export const ENUM_VALUES = {
  fontFamily: ["sans", "serif", "mono"],
  fontWeight: ["100", "200", "300", "400", "500", "600", "700", "800", "900"],
  fontStyle: ["normal", "italic"],
  textAlign: ["left", "center", "right", "justify"],
  textTransform: ["none", "capitalize", "uppercase", "lowercase"],
  textDecoration: ["none", "underline", "line-through", "overline"],
  display: [
    "block",
    "inline",
    "inline-block",
    "flex",
    "inline-flex",
    "grid",
    "none",
  ],
  borderStyle: ["solid", "dashed", "dotted", "none"],
  boxShadow: ["none", "sm", "md", "lg", "xl"],
} as const;

const NUMBER = "(?:\\d{1,4}(?:\\.\\d{1,3})?)";
const PX = new RegExp(`^${NUMBER}px$`);
const SIGNED_PX = new RegExp(`^-?${NUMBER}px$`);
const SIZE = new RegExp(`^(?:auto|${NUMBER}(?:px|%|rem))$`);
const COLOR = /^#[0-9a-f]{6}$/;

const within = (value: string, min: number, max: number) =>
  /^-?\d{1,3}(\.\d{1,3})?$/.test(value) &&
  Number(value) >= min &&
  Number(value) <= max;

const matches = (pattern: RegExp) => (value: string) => pattern.test(value);
const color = matches(COLOR);

const RULES = {
  fontSize: matches(PX),
  lineHeight: (v: string) => within(v, 0.5, 5),
  letterSpacing: (v: string) =>
    v.endsWith("em") && within(v.slice(0, -2), -0.5, 2),
  color,
  backgroundColor: (v: string) => v === "transparent" || color(v),
  width: matches(SIZE),
  height: matches(SIZE),
  marginTop: matches(SIGNED_PX),
  marginRight: matches(SIGNED_PX),
  marginBottom: matches(SIGNED_PX),
  marginLeft: matches(SIGNED_PX),
  paddingTop: matches(PX),
  paddingRight: matches(PX),
  paddingBottom: matches(PX),
  paddingLeft: matches(PX),
  borderColor: color,
  borderWidth: matches(PX),
  opacity: (v: string) => within(v, 0, 100),
  borderRadius: matches(PX),
} satisfies Record<string, (value: string) => boolean>;

export type EditProperty = keyof typeof RULES | keyof typeof ENUM_VALUES;

export const EDIT_PROPERTIES = [
  ...Object.keys(ENUM_VALUES),
  ...Object.keys(RULES),
] as [EditProperty, ...EditProperty[]];

export const BOX_SIDES = SIDES;

/** The value if the property accepts it, otherwise null. */
export function validateValue(
  property: EditProperty,
  value: string,
): string | null {
  if (property in ENUM_VALUES) {
    const allowed: readonly string[] =
      ENUM_VALUES[property as keyof typeof ENUM_VALUES];
    return allowed.includes(value) ? value : null;
  }
  const rule = RULES[property as keyof typeof RULES];
  return rule?.(value) ? value : null;
}

const FONT_STACKS: Record<string, string> = {
  sans: "ui-sans-serif, system-ui, sans-serif",
  serif: "ui-serif, Georgia, serif",
  mono: "ui-monospace, SFMono-Regular, monospace",
};

const SHADOWS: Record<string, string> = {
  none: "none",
  sm: "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
  md: "0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)",
  lg: "0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)",
  xl: "0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
};

const kebab = (name: string) =>
  name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** The inline declaration that previews a value before it is saved. */
export function previewCss(
  property: EditProperty,
  value: string,
): [cssProperty: string, cssValue: string] {
  switch (property) {
    case "fontFamily":
      return ["font-family", FONT_STACKS[value] ?? value];
    case "boxShadow":
      return ["box-shadow", SHADOWS[value] ?? value];
    case "opacity":
      return ["opacity", String(Number(value) / 100)];
    case "textDecoration":
      return ["text-decoration-line", value];
    default:
      return [kebab(property), value];
  }
}

const THEME_NAME = /^--(?:(?:color|text|tracking)-[a-z0-9-]{1,40}|spacing)$/;
const THEME_LENGTH = /^-?\d{1,4}(\.\d{1,4})?(px|rem|em)$/;

export const isThemeName = (name: string) => THEME_NAME.test(name);

/** Same idea for the page-wide theme variables of the Theme tab. */
export function validateThemeValue(name: string, value: string): string | null {
  if (!isThemeName(name)) {
    return null;
  }
  const pattern = name.startsWith("--color-") ? COLOR : THEME_LENGTH;
  return pattern.test(value) ? value : null;
}
