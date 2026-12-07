import type { Change, LayerNode } from "@/lib/visual-edit/protocol";
import { changeKey } from "./changes";
import { type Done, MAX_DONE } from "./notes";

/** `backgroundColor` → "Background color". */
const words = (name: string) => {
  const spaced = name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/** One quick edit, as listed above the chat box. */
export function describeChange(change: Change): string {
  switch (change.kind) {
    case "style":
      return `${words(change.property)} → ${change.value}`;
    case "text":
      return `Text → ${change.value}`;
    case "theme":
      return `${change.name.slice(2)} → ${change.value}`;
    case "move":
      return "Moved";
    default:
      return "Deleted";
  }
}

/** The tag of the element at `loc`, from the preview's element tree. */
export function tagOf(nodes: LayerNode[], loc: string): string | undefined {
  for (const node of nodes) {
    const tag = node.loc === loc ? node.tag : tagOf(node.children, loc);
    if (tag) {
      return tag;
    }
  }
  return undefined;
}

/** What stays of a quick edit once editing ends and it can't be taken back. */
export function toDone(change: Change, layers: LayerNode[]): Done {
  return {
    key: changeKey(change).slice(0, 2_000),
    tag:
      change.kind === "theme"
        ? "theme"
        : (tagOf(layers, change.loc) ?? "element"),
    label: describeChange(change).slice(0, 500),
    where: change.kind === "theme" ? "" : change.loc,
  };
}

/** A later edit of the same thing replaces the earlier one. */
export const mergeDone = (done: Done[], added: Done[]): Done[] =>
  [
    ...done.filter((item) => !added.some((other) => other.key === item.key)),
    ...added,
  ].slice(-MAX_DONE);
