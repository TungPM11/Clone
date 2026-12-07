import { z } from "zod";
import { locSchema } from "@/lib/visual-edit/protocol";

/** Comments the user pinned to elements: they wait for the next chat message. */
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

/** A quick edit already in the code, waiting to be reported with a message. */
const doneSchema = z.object({
  key: z.string().max(2_000),
  tag: z.string().max(40),
  label: z.string().max(500),
  where: z.string().max(600),
});

export type Done = z.infer<typeof doneSchema>;

export const MAX_DONE = 50;

// Storage can be missing, full or blocked: the lists then stay in memory.
function store(key: string, list: unknown[], storage: Storage | undefined) {
  try {
    if (list.length === 0) {
      storage?.removeItem(key);
    } else {
      storage?.setItem(key, JSON.stringify(list));
    }
  } catch {
    // keep them in memory only
  }
}

function read<Item>(
  key: string,
  schema: z.ZodType<Item>,
  max: number,
  storage: Storage | undefined,
): Item[] {
  try {
    const parsed = z
      .array(schema)
      .max(max)
      .safeParse(JSON.parse(storage?.getItem(key) ?? "[]"));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export const saveNotes = (
  chatId: string,
  notes: Note[],
  storage: Storage | undefined = globalThis.localStorage,
) => store(`hpt-notes:${chatId}`, notes, storage);

export const loadNotes = (
  chatId: string,
  storage: Storage | undefined = globalThis.localStorage,
) => read(`hpt-notes:${chatId}`, noteSchema, MAX_NOTES, storage);

export const saveDone = (
  chatId: string,
  done: Done[],
  storage: Storage | undefined = globalThis.localStorage,
) => store(`hpt-done:${chatId}`, done, storage);

export const loadDone = (
  chatId: string,
  storage: Storage | undefined = globalThis.localStorage,
) => read(`hpt-done:${chatId}`, doneSchema, MAX_DONE, storage);
