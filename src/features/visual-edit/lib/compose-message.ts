import type { Done, Note } from "./notes";

const element = (tag: string, loc: string) =>
  loc ? `<${tag}> at ${loc}` : tag;

/** The chat message that carries the waiting design edits with what was typed. */
export function composeMessage(
  text: string,
  notes: Note[],
  done: Done[],
): string {
  const parts = [text];
  if (notes.length > 0) {
    parts.push(
      [
        "Please make these changes:",
        ...notes.map((note, index) => {
          const shown = note.text ? ` "${note.text.slice(0, 80)}"` : "";
          return `${index + 1}. ${element(note.tag, note.loc)}${shown}: ${note.comment}`;
        }),
      ].join("\n"),
    );
  }
  if (done.length > 0) {
    parts.push(
      [
        "Already saved in the code by the visual editor (keep as is, do not redo):",
        ...done.map(
          (item) => `- ${element(item.tag, item.where)}: ${item.label}`,
        ),
      ].join("\n"),
    );
  }
  return parts.filter(Boolean).join("\n\n");
}
