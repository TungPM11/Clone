import { z } from "zod";
import { locSchema } from "@/lib/visual-edit/protocol";

/** Comments the user pinned to elements: shown on the preview, sent nowhere. */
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

const storageKey = (chatId: string) => `hpt-notes:${chatId}`;

// Storage can be missing, full or blocked: the notes then stay in memory.
export function saveNotes(
  chatId: string,
  notes: Note[],
  storage: Storage | undefined = globalThis.localStorage,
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
  storage: Storage | undefined = globalThis.localStorage,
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
