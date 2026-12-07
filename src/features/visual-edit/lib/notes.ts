import { z } from "zod";
import { type Change, locSchema, parseLoc } from "@/lib/visual-edit/protocol";
import { commentMessage } from "./comment";

/** Comments the user pinned to elements, waiting to go with a chat message. */
const noteSchema = z.object({
  id: z.string().max(40),
  loc: locSchema,
  index: z.number().int().min(0),
  tag: z.string().max(40),
  text: z.string().max(2_000).nullable(),
  comment: z.string().max(500),
});

export type Note = z.infer<typeof noteSchema>;

export const MAX_NOTES = 20;

/** The chat message for what was typed plus the pinned comments. */
export function requestText(
  typed: string,
  notes: Note[],
  withLine: boolean,
): string {
  return [
    typed.trim(),
    ...notes.map((note) => commentMessage(note, note.comment, withLine)),
  ]
    .filter(Boolean)
    .join("\n");
}

/** One pending quick edit, as listed above the chat box. */
export function describeChange(change: Change): string {
  if (change.kind === "theme") {
    return `Theme ${change.name.slice(2)} → ${change.value}`;
  }
  const at = parseLoc(change.loc);
  const where = `${at?.path.split("/").at(-1)}:${at?.line}`;
  switch (change.kind) {
    case "style":
      return `${where} ${change.property} → ${change.value}`;
    case "text":
      return `${where} text → "${change.value}"`;
    case "move":
      return `${where} moved ${change.position} line ${parseLoc(change.target)?.line}`;
    default:
      return `${where} deleted`;
  }
}

const storageKey = (chatId: string) => `hpt-notes:${chatId}`;

// Storage can be missing, full or blocked: the notes then stay in memory.
export function saveNotes(
  chatId: string,
  notes: Note[],
  storage: Storage | undefined = globalThis.sessionStorage,
): void {
  try {
    if (notes.length === 0) {
      storage?.removeItem(storageKey(chatId));
    } else {
      storage?.setItem(storageKey(chatId), JSON.stringify(notes));
    }
  } catch {
    // keep them in memory only
  }
}

export function loadNotes(
  chatId: string,
  storage: Storage | undefined = globalThis.sessionStorage,
): Note[] {
  try {
    const parsed = z
      .array(noteSchema)
      .max(MAX_NOTES)
      .safeParse(JSON.parse(storage?.getItem(storageKey(chatId)) ?? "[]"));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
