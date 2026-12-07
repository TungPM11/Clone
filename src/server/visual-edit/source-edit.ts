import { parse } from "@babel/parser";
import {
  EDIT_PROPERTIES,
  type EditProperty,
} from "@/lib/visual-edit/properties";
import { type Change, parseLoc } from "@/lib/visual-edit/protocol";
import type { ProjectFile } from "@/server/hpt/project-files";
import { applyClass } from "./classes";

/**
 * Edits project files in place: only the characters that have to change are
 * spliced, the rest of each file stays byte for byte.
 */

export interface Capabilities {
  found: boolean;
  text: boolean;
  deletable: boolean;
  locked: EditProperty[];
  /** Elements this one may be moved next to. */
  siblings: string[];
}

export const THEME_PATH = "src/theme.css";

// A structural view of the Babel AST: only what is read here.
interface Node {
  type: string;
  start: number;
  end: number;
  loc: { start: { line: number; column: number } };
  value?: unknown;
  name?: unknown;
  [key: string]: unknown;
}

interface Splice {
  start: number;
  end: number;
  text: string;
  isDelete?: boolean;
}

function parseFile(content: string): Node | null {
  try {
    return parse(content, {
      sourceType: "module",
      plugins: ["jsx", "typescript"],
    }).program as unknown as Node;
  } catch {
    return null;
  }
}

function walk(
  node: unknown,
  visit: (node: Node, parent: Node | null) => void,
  parent: Node | null = null,
) {
  if (Array.isArray(node)) {
    for (const child of node) {
      walk(child, visit, parent);
    }
    return;
  }
  const current = node as Node | null;
  if (!current || typeof current.type !== "string") {
    return;
  }
  visit(current, parent);
  for (const [key, value] of Object.entries(current)) {
    if (key !== "loc" && value && typeof value === "object") {
      walk(value, visit, current);
    }
  }
}

function findElement(program: Node, line: number, column: number) {
  let found: { element: Node; parent: Node | null } | null = null;
  walk(program, (node, parent) => {
    if (
      node.type === "JSXElement" &&
      node.loc.start.line === line &&
      node.loc.start.column === column
    ) {
      found = { element: node, parent };
    }
  });
  return found as { element: Node; parent: Node | null } | null;
}

const attributeName = (attribute: Node) =>
  (attribute.name as Node | undefined)?.name;

function opening(element: Node) {
  const node = element.openingElement as Node;
  return { node, attributes: node.attributes as Node[] };
}

const SHORTHANDS: Record<string, RegExp> = {
  margin: /^margin/,
  padding: /^padding/,
  border: /^border(Color|Style|Width)$/,
  background: /^backgroundColor$/,
  font: /^(font|lineHeight)/,
};

/** Properties an inline `style` already decides (a class could not win). */
function lockedByStyle(attribute: Node): EditProperty[] {
  const expression = (attribute.value as Node | undefined)?.expression as
    | Node
    | undefined;
  if (expression?.type !== "ObjectExpression") {
    return [...EDIT_PROPERTIES];
  }
  const locked: EditProperty[] = [];
  for (const property of expression.properties as Node[]) {
    const key = property.key as Node | undefined;
    const name = key?.name ?? key?.value;
    if (
      property.type !== "ObjectProperty" ||
      property.computed ||
      typeof name !== "string"
    ) {
      return [...EDIT_PROPERTIES];
    }
    const shorthand = SHORTHANDS[name];
    locked.push(
      ...EDIT_PROPERTIES.filter(
        (item) => item === name || shorthand?.test(item),
      ),
    );
  }
  return locked;
}

/** The static className, or null when it is computed. */
function classNameOf(element: Node) {
  const attribute = opening(element).attributes.find(
    (item) => attributeName(item) === "className",
  );
  if (!attribute) {
    return { value: "", node: null };
  }
  let node = attribute.value as Node | null;
  if (node?.type === "JSXExpressionContainer") {
    node = node.expression as Node;
  }
  return node?.type === "StringLiteral"
    ? { value: node.value as string, node: attribute.value as Node }
    : null;
}

function lockedProperties(element: Node): EditProperty[] {
  const { attributes } = opening(element);
  if (
    attributes.some((item) => item.type === "JSXSpreadAttribute") ||
    !classNameOf(element)
  ) {
    return [...EDIT_PROPERTIES];
  }
  const style = attributes.find((item) => attributeName(item) === "style");
  return style ? lockedByStyle(style) : [];
}

/** True when the element's children are literal JSX text only. */
function hasStaticText(element: Node) {
  const children = element.children as Node[];
  return (
    children.every((child) => child.type === "JSXText") &&
    children.some((child) => (child.value as string).trim() !== "")
  );
}

const isDeletable = (parent: Node | null) =>
  parent?.type === "JSXElement" || parent?.type === "JSXFragment";

interface LiteralMatch {
  path: string;
  node: Node;
  inAttribute: boolean;
}

/** String literals under src/ equal to `text`: where data text comes from. */
function findLiterals(files: ProjectFile[], text: string): LiteralMatch[] {
  const matches: LiteralMatch[] = [];
  if (text.trim() === "") {
    return matches;
  }
  for (const file of files) {
    if (!/^src\/.+\.[jt]sx?$/.test(file.path)) {
      continue;
    }
    const program = parseFile(file.content);
    walk(program, (node, parent) => {
      if (
        node.type !== "StringLiteral" ||
        node.value !== text ||
        parent?.type === "ImportDeclaration" ||
        // An object key names a field; it is not text to rewrite.
        (parent?.type === "ObjectProperty" && parent.key === node) ||
        (parent?.type === "JSXAttribute" &&
          attributeName(parent) === "className")
      ) {
        return;
      }
      matches.push({
        path: file.path,
        node,
        inAttribute: parent?.type === "JSXAttribute",
      });
    });
  }
  return matches;
}

export function inspectElement(
  files: ProjectFile[],
  loc: string,
  original: string | null,
): Capabilities {
  const none = {
    found: false,
    text: false,
    deletable: false,
    locked: [],
    siblings: [],
  };
  const target = parseLoc(loc);
  const file = files.find((item) => item.path === target?.path);
  const program = file && parseFile(file.content);
  const found =
    program && target && findElement(program, target.line, target.column);
  if (!found) {
    return none;
  }
  const { element, parent } = found;
  const hasExpression = (element.children as Node[]).some(
    (child) => child.type === "JSXExpressionContainer",
  );
  return {
    found: true,
    text:
      hasStaticText(element) ||
      (hasExpression &&
        original !== null &&
        findLiterals(files, original).length === 1),
    deletable: isDeletable(parent),
    locked: lockedProperties(element),
    siblings: isDeletable(parent)
      ? ((parent as Node).children as Node[])
          .filter((child) => child.type === "JSXElement" && child !== element)
          .map(
            ({ loc: at }) =>
              `${target?.path}:${at.start.line}:${at.start.column}`,
          )
      : [],
  };
}

function jsxText(element: Node, content: string, value: string): Splice {
  const children = element.children as Node[];
  const start = (children[0] as Node).start;
  const end = (children.at(-1) as Node).end;
  const old = content.slice(start, end);
  const lead = /^\s*/.exec(old)?.[0] ?? "";
  const tail = /\s*$/.exec(old)?.[0] ?? "";
  // Characters JSX text would read as syntax or an entity.
  const safe =
    /[{}<>&]/.test(value) || value.trim() !== value || value.includes("\n")
      ? `{${JSON.stringify(value)}}`
      : value;
  return { start, end, text: `${lead}${safe}${tail}` };
}

// A quoted JSX attribute cannot hold quotes or newlines, and decodes entities.
const jsxAttributeValue = (value: string) =>
  /["\n]|&#?\w+;/.test(value) ? `{${JSON.stringify(value)}}` : `"${value}"`;

/** What a child of an element renders, without its indentation. */
function slotOf(child: Node, content: string) {
  const isComment =
    child.type === "JSXExpressionContainer" &&
    (child.expression as Node).type === "JSXEmptyExpression";
  const raw = content.slice(child.start, child.end);
  if (isComment || (child.type === "JSXText" && raw.trim() === "")) {
    return null;
  }
  if (child.type !== "JSXText") {
    return { node: child, start: child.start, end: child.end };
  }
  return {
    node: child,
    start: child.start + raw.length - raw.trimStart().length,
    end: child.end - (raw.length - raw.trimEnd().length),
  };
}

/** The text of `[start, end]` once the splices inside it are applied. */
function splice(
  content: string,
  list: Splice[],
  start = 0,
  end = content.length,
) {
  let text = content.slice(start, end);
  for (const item of [...list].sort((a, b) => b.start - a.start)) {
    text =
      text.slice(0, item.start - start) +
      item.text +
      text.slice(item.end - start);
  }
  return text;
}

interface Move {
  element: Node;
  target: Node;
  after: boolean;
}

/**
 * Reorders the children of one element: each place gets what now belongs
 * there, with the other edits inside it, so whitespace and comments stay put.
 */
function reorder(
  content: string,
  parent: Node,
  moves: Move[],
  list: Splice[],
): Splice[] {
  const slots = (parent.children as Node[]).flatMap(
    (child) => slotOf(child, content) ?? [],
  );
  const order = [...slots];
  for (const { element, target, after } of moves) {
    const from = order.findIndex((slot) => slot.node === element);
    const [moved] = order.splice(from, 1);
    const to = order.findIndex((slot) => slot.node === target);
    order.splice(after ? to + 1 : to, 0, moved as (typeof slots)[number]);
  }
  const inside = (item: Splice, slot: { start: number; end: number }) =>
    item.start >= slot.start && item.end <= slot.end;
  const placed = slots.map((slot, index) => {
    const source = order[index] as (typeof slots)[number];
    return {
      start: slot.start,
      end: slot.end,
      text: splice(
        content,
        list.filter((item) => inside(item, source)),
        source.start,
        source.end,
      ),
    };
  });
  return [
    ...list.filter((item) => !slots.some((slot) => inside(item, slot))),
    ...placed,
  ];
}

export type EditResult =
  | { ok: true; files: Map<string, string> }
  | { ok: false; loc: string; reason: string };

type ElementChange = Exclude<Change, { kind: "theme" }>;

export function editProject(
  files: ProjectFile[],
  changes: ElementChange[],
): EditResult {
  const splices = new Map<string, Splice[]>();
  const add = (path: string, next: Splice) => {
    // Two elements can show one literal: write that range once, last wins.
    const others = (splices.get(path) ?? []).filter(
      (item) => item.start !== next.start || item.end !== next.end,
    );
    splices.set(path, [...others, next]);
  };
  const programs = new Map<string, Node | null>();

  const moves = new Map<string, Map<Node, Move[]>>();
  const locate = (loc: string) => {
    const target = parseLoc(loc);
    const file = files.find((item) => item.path === target?.path);
    if (!(target && file)) {
      return null;
    }
    if (!programs.has(file.path)) {
      programs.set(file.path, parseFile(file.content));
    }
    const program = programs.get(file.path);
    const found = program && findElement(program, target.line, target.column);
    return found ? { ...found, file } : null;
  };

  for (const change of changes) {
    if (change.kind !== "move") {
      continue;
    }
    const moved = locate(change.loc);
    const next = locate(change.target);
    const parent = moved?.parent;
    if (
      !(moved && next && parent && isDeletable(parent)) ||
      next.parent !== parent ||
      next.element === moved.element
    ) {
      return {
        ok: false,
        loc: change.loc,
        reason: "These elements cannot change places.",
      };
    }
    const parents = moves.get(moved.file.path) ?? new Map<Node, Move[]>();
    parents.set(parent, [
      ...(parents.get(parent) ?? []),
      {
        element: moved.element,
        target: next.element,
        after: change.position === "after",
      },
    ]);
    moves.set(moved.file.path, parents);
  }

  const byLoc = Map.groupBy(
    changes.filter((change) => change.kind !== "move"),
    (change) => change.loc,
  );
  for (const [loc, group] of byLoc) {
    const fail = (reason: string): EditResult => ({ ok: false, loc, reason });
    const found = locate(loc);
    if (!found) {
      return fail("This element is no longer in the code.");
    }
    const { element, parent, file } = found;

    if (group.some((change) => change.kind === "delete")) {
      if (!isDeletable(parent)) {
        return fail("This element cannot be removed on its own.");
      }
      add(file.path, {
        start: element.start,
        end: element.end,
        text: "",
        isDelete: true,
      });
      continue;
    }

    const locked = lockedProperties(element);
    const current = classNameOf(element);
    let className = current?.value ?? "";
    let styled = false;
    for (const change of group) {
      if (change.kind === "style") {
        if (locked.includes(change.property)) {
          return fail("The code sets this style in a way HPT cannot edit.");
        }
        className = applyClass(className, change.property, change.value);
        styled = true;
      } else if (change.kind === "text") {
        if (hasStaticText(element)) {
          add(file.path, jsxText(element, file.content, change.value));
          continue;
        }
        const matches = findLiterals(files, change.original);
        const [match] = matches;
        if (matches.length !== 1 || !match) {
          return fail("This text cannot be traced to one place in the code.");
        }
        add(match.path, {
          start: match.node.start,
          end: match.node.end,
          text: match.inAttribute
            ? jsxAttributeValue(change.value)
            : JSON.stringify(change.value),
        });
      }
    }
    if (styled) {
      const value = jsxAttributeValue(className);
      const name = opening(element).node.name as Node;
      add(
        file.path,
        current?.node
          ? { start: current.node.start, end: current.node.end, text: value }
          : { start: name.end, end: name.end, text: ` className=${value}` },
      );
    }
  }

  const result = new Map<string, string>();
  for (const path of new Set([...splices.keys(), ...moves.keys()])) {
    const source = files.find((item) => item.path === path)?.content ?? "";
    const list = splices.get(path) ?? [];
    const deleted = list.filter((item) => item.isDelete);
    // An edit inside a removed element has nothing left to change.
    let kept = list.filter(
      (item) =>
        !deleted.some(
          (outer) =>
            outer !== item &&
            item.start >= outer.start &&
            item.end <= outer.end,
        ),
    );
    // Innermost first, so a moved block takes its own reordering with it.
    const parents = [...(moves.get(path) ?? [])].sort(
      ([a], [b]) => a.end - a.start - (b.end - b.start),
    );
    for (const [parent, group] of parents) {
      kept = reorder(source, parent, group, kept);
    }
    const content = splice(source, kept);
    if (!parseFile(content)) {
      return {
        ok: false,
        loc: changes[0]?.loc ?? "",
        reason: `The edit would break ${path}.`,
      };
    }
    result.set(path, content);
  }
  return { ok: true, files: result };
}

const THEME_HEADER = "/* Written by the Theme tab. */";

/**
 * The theme file with the changed variables applied. Anything above the Theme
 * tab's own block was written by someone else and is kept.
 */
export function themeCss(
  existing: string,
  changes: { name: string; value: string }[],
): string {
  const at = existing.indexOf(THEME_HEADER);
  const kept = at < 0 ? existing : existing.slice(0, at);
  const own = at < 0 ? "" : existing.slice(at);
  const variables = new Map<string, string>();
  for (const match of own.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;{}]+);/g)) {
    variables.set(match[1] as string, (match[2] as string).trim());
  }
  for (const { name, value } of changes) {
    variables.set(name, value);
  }
  const body = [...variables].map(([name, value]) => `  ${name}: ${value};`);
  return `${kept}${THEME_HEADER}\n:root {\n${body.join("\n")}\n}\n`;
}
