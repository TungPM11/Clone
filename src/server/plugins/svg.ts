/**
 * Allowlist-based SVG sanitizer for third-party logos served from `public/`.
 *
 * Design: a small hand-written tokenizer walks the markup once and re-serializes
 * only what is known to be safe. Nothing is passed through by default:
 *  - elements outside ELEMENTS are dropped together with their subtree
 *    (`a` is unwrapped, its children are kept);
 *  - attributes outside ATTRIBUTES are dropped;
 *  - every kept attribute value is checked for script URLs, external `url()`
 *    references and CSS escapes; `href`/`xlink:href` only accept `#fragment`;
 *  - `<style>` content and `style=""` go through a tiny CSS filter that keeps
 *    plain rules and `@media`, and drops `@import`, external `url()` and escapes;
 *  - comments and CDATA are dropped; DOCTYPE, `<!ENTITY`, and processing
 *    instructions reject the whole input; malformed markup returns null.
 * The output is serialized canonically, so sanitizeSvg(sanitizeSvg(x)) is
 * identical to sanitizeSvg(x).
 */

export const MAX_SVG_LENGTH = 20_000;
const MAX_DEPTH = 64;

const ELEMENT_NAMES = [
  "svg",
  "g",
  "defs",
  "symbol",
  "use",
  "title",
  "desc",
  "style",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "clipPath",
  "mask",
  "pattern",
  "linearGradient",
  "radialGradient",
  "stop",
  "filter",
  "feBlend",
  "feColorMatrix",
  "feComposite",
  "feFlood",
  "feGaussianBlur",
  "feMerge",
  "feMergeNode",
  "feOffset",
];

const ATTRIBUTE_NAMES = [
  "id",
  "class",
  "style",
  "xmlns",
  "xmlns:xlink",
  "xml:space",
  "version",
  "viewBox",
  "preserveAspectRatio",
  "width",
  "height",
  "x",
  "y",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x1",
  "y1",
  "x2",
  "y2",
  "fx",
  "fy",
  "dx",
  "dy",
  "d",
  "points",
  "transform",
  "offset",
  "href",
  "xlink:href",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "color",
  "display",
  "visibility",
  "clip-path",
  "clip-rule",
  "mask",
  "filter",
  "stop-color",
  "stop-opacity",
  "flood-color",
  "flood-opacity",
  "color-interpolation-filters",
  "mix-blend-mode",
  "isolation",
  "vector-effect",
  "shape-rendering",
  "gradientUnits",
  "gradientTransform",
  "spreadMethod",
  "patternUnits",
  "patternContentUnits",
  "patternTransform",
  "maskUnits",
  "maskContentUnits",
  "clipPathUnits",
  "filterUnits",
  "primitiveUnits",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "letter-spacing",
  "in",
  "in2",
  "result",
  "stdDeviation",
  "mode",
  "type",
  "values",
  "operator",
  "k1",
  "k2",
  "k3",
  "k4",
  "role",
  "aria-hidden",
  "aria-label",
  "focusable",
];

const ELEMENTS = new Map(ELEMENT_NAMES.map((n) => [n.toLowerCase(), n]));
const ATTRIBUTES = new Map(ATTRIBUTE_NAMES.map((n) => [n.toLowerCase(), n]));
const TEXT_ELEMENTS = new Set(["text", "tspan", "title", "desc"]);
const HREF_ELEMENTS = new Set([
  "use",
  "linearGradient",
  "radialGradient",
  "pattern",
]);
const XMLNS_VALUES = new Map([
  ["xmlns", "http://www.w3.org/2000/svg"],
  ["xmlns:xlink", "http://www.w3.org/1999/xlink"],
]);

const FRAGMENT = /^#[A-Za-z0-9_.:-]+$/;
const NAME = /^[A-Za-z][A-Za-z0-9_.:-]*$/;

// ---------------------------------------------------------------- values

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function codePointChar(code: number): string {
  const invalid = code === 0 || code > 0x10ffff;
  const surrogate = code >= 0xd800 && code <= 0xdfff;
  return invalid || surrogate ? "" : String.fromCodePoint(code);
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|(amp|lt|gt|quot|apos));/gi,
    (_match: string, hex?: string, dec?: string, named?: string) => {
      if (named) {
        return NAMED_ENTITIES[named.toLowerCase()] ?? "";
      }
      return codePointChar(Number.parseInt(hex ?? dec ?? "0", hex ? 16 : 10));
    },
  );
}

function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

function isInvisible(code: number): boolean {
  return (
    code <= 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x200b && code <= 0x200f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0xfeff
  );
}

/** Removes whitespace and control characters, which browsers ignore inside URL schemes. */
function stripInvisible(value: string): string {
  let out = "";
  for (const ch of value) {
    out += isInvisible(ch.codePointAt(0) ?? 0) ? "" : ch;
  }
  return out;
}

/** True when every `url(` in the value is a same-document `url(#id)`. */
function urlsAreLocal(value: string): boolean {
  const all = value.match(/url\s*\(/gi)?.length ?? 0;
  const local =
    value.match(/url\(\s*(["']?)#[A-Za-z0-9_.:-]+\1\s*\)/gi)?.length ?? 0;
  return all === local;
}

const FORBIDDEN_VALUE =
  /javascript:|vbscript:|data:|@import|expression\s*\(|behavior\s*:|-moz-binding|image-set\s*\(|\bsrc\s*\(|\bimage\s*\(|element\s*\(|cross-fade\s*\(/i;

/** A value is safe if it has no script/data URLs, escapes, or external url(). */
function isSafeValue(value: string): boolean {
  if (value.includes("\\")) {
    return false;
  }
  if (FORBIDDEN_VALUE.test(stripInvisible(value))) {
    return false;
  }
  return urlsAreLocal(value);
}

// ------------------------------------------------------------------- CSS

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

interface ScanState {
  depth: number;
  quote: string;
}

/** Advances the paren/quote scan; true when `ch` is a top-level separator. */
function scan(state: ScanState, ch: string, separator: string): boolean {
  if (state.quote) {
    state.quote = ch === state.quote ? "" : state.quote;
    return false;
  }
  if (ch === '"' || ch === "'") {
    state.quote = ch;
  } else if (ch === "(") {
    state.depth += 1;
  } else if (ch === ")") {
    state.depth = Math.max(0, state.depth - 1);
  }
  return ch === separator && state.depth === 0;
}

/** Splits on `separator` outside parentheses and quotes. */
function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  const state: ScanState = { depth: 0, quote: "" };
  let current = "";
  for (const ch of input) {
    if (scan(state, ch, separator)) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function sanitizeDeclaration(raw: string): string | null {
  const colon = raw.indexOf(":");
  if (colon < 1) {
    return null;
  }
  const property = raw.slice(0, colon).trim();
  const value = collapse(raw.slice(colon + 1));
  if (!/^-?[A-Za-z][A-Za-z-]*$/.test(property) || value === "") {
    return null;
  }
  if (/[{}<&]/.test(value) || !isSafeValue(value)) {
    return null;
  }
  return `${property}:${value}`;
}

function sanitizeDeclarations(body: string): string {
  return splitTopLevel(body, ";")
    .map(sanitizeDeclaration)
    .filter((d): d is string => d !== null)
    .join(";");
}

function matchingBrace(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    depth += css.charAt(i) === "{" ? 1 : 0;
    depth -= css.charAt(i) === "}" ? 1 : 0;
    if (depth === 0) {
      return i;
    }
  }
  return -1;
}

const SELECTOR = /^[\w\s.#:,>+~*[\]="'()^$|-]+$/;
const MEDIA_PRELUDE = /^[\w\s():,.%-]+$/;
const MAX_CSS_DEPTH = 2;

/** Sanitizes one rule (`prelude{inner}`); returns "" when dropped. */
function sanitizeRule(prelude: string, inner: string, depth: number): string {
  if (prelude.startsWith("@")) {
    const params = /^@media\s+(.+)$/i.exec(prelude)?.[1];
    if (!params || depth >= MAX_CSS_DEPTH || !MEDIA_PRELUDE.test(params)) {
      return "";
    }
    const rules = sanitizeCssBlock(inner, depth + 1);
    return rules ? `@media ${params}{${rules}}` : "";
  }
  if (!SELECTOR.test(prelude) || inner.includes("{")) {
    return "";
  }
  const declarations = sanitizeDeclarations(inner);
  return declarations ? `${prelude}{${declarations}}` : "";
}

/** Reads the item at `i`; returns its sanitized text and the next index (-1: stop). */
function readCssItem(
  css: string,
  i: number,
  depth: number,
): { out: string; next: number } {
  const brace = css.indexOf("{", i);
  const semicolon = css.indexOf(";", i);
  const isStatement =
    css.charAt(i) === "@" &&
    semicolon !== -1 &&
    (brace === -1 || semicolon < brace);
  if (isStatement) {
    return { out: "", next: semicolon + 1 }; // @import and friends: drop
  }
  const end = brace === -1 ? -1 : matchingBrace(css, brace);
  if (end === -1) {
    return { out: "", next: -1 };
  }
  const prelude = collapse(css.slice(i, brace));
  return {
    out: sanitizeRule(prelude, css.slice(brace + 1, end), depth),
    next: end + 1,
  };
}

function sanitizeCssBlock(css: string, depth: number): string {
  let out = "";
  let i = 0;
  while (i < css.length && i >= 0) {
    if (/[\s}]/.test(css.charAt(i))) {
      i += 1;
      continue;
    }
    const item = readCssItem(css, i, depth);
    out += item.out;
    i = item.next;
  }
  return out;
}

function sanitizeStylesheet(css: string): string {
  const unwrapped = css.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  const withoutComments = unwrapped.replace(/\/\*[\s\S]*?\*\//g, " ");
  if (/[<&\\]/.test(withoutComments)) {
    return "";
  }
  return sanitizeCssBlock(withoutComments, 0);
}

// -------------------------------------------------------------- tokenizer

interface Attr {
  name: string;
  value: string;
}

interface OpenTag {
  name: string;
  attrs: Attr[];
  selfClosing: boolean;
  end: number;
}

function skipSpace(src: string, from: number): number {
  let i = from;
  while (i < src.length && /\s/.test(src.charAt(i))) {
    i += 1;
  }
  return i;
}

interface ParsedAttribute {
  name: string;
  value: string | null;
  end: number;
}

/** Parses `name`, `name=value` or `name='value'` at `from` (valueless: value null). */
function parseAttribute(src: string, from: number): ParsedAttribute | null {
  const name = /^[^\s=/>"'<]+/.exec(src.slice(from))?.[0];
  if (!name) {
    return null;
  }
  const afterName = from + name.length;
  const eq = skipSpace(src, afterName);
  if (src.charAt(eq) !== "=") {
    return { name, value: null, end: afterName };
  }
  const start = skipSpace(src, eq + 1);
  const quote = src.charAt(start);
  if (quote === '"' || quote === "'") {
    const close = src.indexOf(quote, start + 1);
    return close === -1
      ? null
      : { name, value: src.slice(start + 1, close), end: close + 1 };
  }
  const bare = /^[^\s>"'=<`]+/.exec(src.slice(start))?.[0];
  return bare ? { name, value: bare, end: start + bare.length } : null;
}

/** Recognizes `>` or `/>` at `i`; null when not a tag end or malformed. */
function tagEnd(
  src: string,
  i: number,
): { selfClosing: boolean; end: number } | null {
  if (src.charAt(i) === ">") {
    return { selfClosing: false, end: i + 1 };
  }
  return src.startsWith("/>", i) ? { selfClosing: true, end: i + 2 } : null;
}

/** Parses an open tag starting at `<`. Returns null when malformed. */
function parseOpenTag(src: string, start: number): OpenTag | null {
  const name = /^<([A-Za-z][A-Za-z0-9_.:-]*)/.exec(src.slice(start))?.[1];
  if (!name) {
    return null;
  }
  const attrs: Attr[] = [];
  const seen = new Set<string>();
  let i = start + 1 + name.length;
  while (i < src.length) {
    i = skipSpace(src, i);
    const close = tagEnd(src, i);
    if (close) {
      return { name, attrs, ...close };
    }
    const attr = parseAttribute(src, i);
    if (!attr || seen.has(attr.name.toLowerCase())) {
      return null;
    }
    seen.add(attr.name.toLowerCase());
    if (attr.value !== null) {
      attrs.push({ name: attr.name, value: attr.value });
    }
    i = attr.end;
  }
  return null;
}

/** Filters one attribute; returns the serialized form or null to drop it. */
function sanitizeAttribute(element: string, attr: Attr): string | null {
  const name = ATTRIBUTES.get(attr.name.toLowerCase());
  if (!name) {
    return null;
  }
  const value = decodeEntities(attr.value);
  if (name === "xmlns" || name === "xmlns:xlink") {
    return value === XMLNS_VALUES.get(name)
      ? `${name}="${escapeAttribute(value)}"`
      : null;
  }
  if (name === "href" || name === "xlink:href") {
    const target = value.trim();
    return HREF_ELEMENTS.has(element) && FRAGMENT.test(target)
      ? `${name}="${escapeAttribute(target)}"`
      : null;
  }
  if (name === "style") {
    const declarations = sanitizeDeclarations(
      value.replace(/\/\*[\s\S]*?\*\//g, " "),
    );
    return declarations ? `style="${escapeAttribute(declarations)}"` : null;
  }
  return isSafeValue(value) ? `${name}="${escapeAttribute(value)}"` : null;
}

function serializeAttributes(
  element: string,
  attrs: Attr[],
  skip?: string,
): string {
  return attrs
    .map((a) => sanitizeAttribute(element, a))
    .filter((a): a is string => a !== null && !(skip && a.startsWith(skip)))
    .map((a) => ` ${a}`)
    .join("");
}

type Mode = "keep" | "unwrap" | "drop";

interface Frame {
  lower: string;
  canonical: string;
  mode: Mode;
}

interface State {
  src: string;
  i: number;
  stack: Frame[];
  dropping: number;
  rootSeen: boolean;
  rootClosed: boolean;
  out: string;
}

function modeFor(state: State, lower: string): Mode {
  if (state.dropping > 0) {
    return "drop";
  }
  if (lower === "svg") {
    return state.stack.length > 0 ? "drop" : "keep"; // nested <svg> dropped
  }
  if (lower === "a") {
    return "unwrap";
  }
  return ELEMENTS.has(lower) ? "keep" : "drop";
}

function readText(state: State): boolean {
  const next = state.src.indexOf("<", state.i);
  const end = next === -1 ? state.src.length : next;
  const text = state.src.slice(state.i, end);
  state.i = end;
  const top = state.stack[state.stack.length - 1];
  if (!top) {
    return text.trim() === "";
  }
  const keepText =
    state.dropping === 0 && top.mode === "keep" && TEXT_ELEMENTS.has(top.lower);
  state.out += keepText ? escapeText(decodeEntities(text)) : "";
  return true;
}

const XML_DECLARATION = /^<\?xml(?:\s[^<>]*)?\?>/;
const SIMPLE_DOCTYPE = /^<!DOCTYPE\s[^<>[\]]*>/i;

/** Inert prolog before the root: an XML declaration or a DOCTYPE without internal subset. */
function skipProlog(state: State): boolean {
  if (state.rootSeen || state.out !== "") {
    return false;
  }
  const rest = state.src.slice(state.i);
  const match = XML_DECLARATION.exec(rest) ?? SIMPLE_DOCTYPE.exec(rest);
  if (!match || /<!ENTITY/i.test(match[0])) {
    return false;
  }
  state.i += match[0].length;
  return true;
}

/** Skips comments, CDATA and the prolog. False on other PIs, DOCTYPE subsets, ENTITY. */
function skipMarkup(state: State): boolean {
  const { src, i } = state;
  const terminators: [string, string][] = [
    ["<!--", "-->"],
    ["<![CDATA[", "]]>"],
  ];
  for (const [open, close] of terminators) {
    if (src.startsWith(open, i)) {
      const end = src.indexOf(close, i + open.length);
      state.i = end === -1 ? src.length : end + close.length;
      return end !== -1;
    }
  }
  return skipProlog(state);
}

function readClose(state: State): boolean {
  const end = state.src.indexOf(">", state.i);
  if (end === -1) {
    return false;
  }
  const name = state.src.slice(state.i + 2, end).trim();
  const frame = state.stack.pop();
  if (!(NAME.test(name) && frame) || frame.lower !== name.toLowerCase()) {
    return false;
  }
  if (frame.mode === "drop") {
    state.dropping -= 1;
  } else if (frame.mode === "keep") {
    state.out += `</${frame.canonical}>`;
  }
  state.rootClosed = state.stack.length === 0;
  state.i = end + 1;
  return true;
}

/** Consumes the raw text of <style>/<script>; emits sanitized CSS for kept <style>. */
function readRawText(state: State, tag: OpenTag, mode: Mode): boolean {
  const lower = tag.name.toLowerCase();
  const isStyle = lower === "style" && mode === "keep";
  if (tag.selfClosing) {
    state.out += isStyle ? "<style/>" : "";
    return true;
  }
  const closer = new RegExp(`</${lower}(?=[\\s>])`, "ig");
  closer.lastIndex = state.i;
  const match = closer.exec(state.src);
  const end = match ? state.src.indexOf(">", match.index) : -1;
  if (!match || end === -1) {
    return false;
  }
  if (isStyle) {
    const attrs = serializeAttributes("style", tag.attrs, "style=");
    const body = sanitizeStylesheet(state.src.slice(state.i, match.index));
    state.out += `<style${attrs}>${body}</style>`;
  }
  state.i = end + 1;
  return true;
}

function readOpen(state: State): boolean {
  const tag = parseOpenTag(state.src, state.i);
  if (!tag) {
    return false;
  }
  state.i = tag.end;
  const lower = tag.name.toLowerCase();
  if (state.stack.length === 0) {
    if (state.rootSeen || state.rootClosed || lower !== "svg") {
      return false;
    }
    state.rootSeen = true;
  }
  const mode = modeFor(state, lower);
  if (lower === "style" || lower === "script") {
    return readRawText(state, tag, mode);
  }
  const canonical = ELEMENTS.get(lower) ?? tag.name;
  if (mode === "keep") {
    const attrs = serializeAttributes(canonical, tag.attrs);
    state.out += `<${canonical}${attrs}${tag.selfClosing ? "/>" : ">"}`;
  }
  if (tag.selfClosing) {
    state.rootClosed = state.stack.length === 0;
    return true;
  }
  if (state.stack.length >= MAX_DEPTH) {
    return false;
  }
  state.dropping += mode === "drop" ? 1 : 0;
  state.stack.push({ lower, canonical, mode });
  return true;
}

function step(state: State): boolean {
  const { src, i } = state;
  if (src.charAt(i) !== "<") {
    return readText(state);
  }
  if (src.startsWith("</", i)) {
    return readClose(state);
  }
  if (src.startsWith("<!", i) || src.startsWith("<?", i)) {
    return skipMarkup(state);
  }
  return readOpen(state);
}

export function sanitizeSvg(input: string): string | null {
  if (typeof input !== "string" || input.length > MAX_SVG_LENGTH) {
    return null;
  }
  const src = input.replace(/^\ufeff/, "").trim();
  if (src === "") {
    return null;
  }
  const state: State = {
    src,
    i: 0,
    stack: [],
    dropping: 0,
    rootSeen: false,
    rootClosed: false,
    out: "",
  };
  while (state.i < src.length) {
    if (!step(state)) {
      return null;
    }
  }
  return state.stack.length === 0 && state.rootSeen ? state.out : null;
}
