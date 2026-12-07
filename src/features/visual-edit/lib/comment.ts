import { parseLoc, type SelectedElement } from "@/lib/visual-edit/protocol";

const SHOWN_TEXT = 80;

/** A chat request that says which element the user meant. */
export function commentMessage(
  element: Pick<SelectedElement, "loc" | "tag" | "text">,
  comment: string,
  withLine = true,
): string {
  const at = parseLoc(element.loc);
  // The text comes from the generated page: keep it short and on one line.
  const text = element.text?.replace(/\s+/g, " ").trim();
  const shown =
    text && text.length > SHOWN_TEXT ? `${text.slice(0, SHOWN_TEXT)}…` : text;
  const tag = element.tag.replace(/[^a-z0-9-]/gi, "");
  const line = withLine ? `, line ${at?.line}` : "";
  return `In ${at?.path}${line}, the <${tag}> element${
    shown ? ` that shows "${shown}"` : ""
  }: ${comment.trim()}`;
}
