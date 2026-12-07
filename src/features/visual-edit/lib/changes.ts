import { z } from "zod";
import { type EditProperty, previewCss } from "@/lib/visual-edit/properties";
import {
  type Change,
  changeSchema,
  hashesSchema,
  MAX_CHANGES,
  parseLoc,
} from "@/lib/visual-edit/protocol";

/** Edits made on the shown build: the list itself, undo/redo, and the build they belong to. */
export interface EditState {
  changes: Change[];
  past: Change[][];
  future: Change[][];
  hashes: Record<string, string>;
}

export const emptyState = (hashes: Record<string, string> = {}): EditState => ({
  changes: [],
  past: [],
  future: [],
  hashes,
});

export function changeKey(change: Change): string {
  switch (change.kind) {
    case "style":
      return `style ${change.loc} ${change.property}`;
    case "text":
      return `text ${change.loc} ${change.original}`;
    case "delete":
      return `delete ${change.loc}`;
    case "move":
      return `move ${change.loc} ${change.target} ${change.position}`;
    default:
      return `theme ${change.name}`;
  }
}

function commit(state: EditState, changes: Change[]): EditState {
  return {
    ...state,
    changes,
    past: [...state.past, state.changes].slice(-100),
    future: [],
  };
}

export function addChange(state: EditState, change: Change): EditState {
  const key = changeKey(change);
  const others = state.changes.filter((item) => changeKey(item) !== key);
  return others.length >= MAX_CHANGES
    ? state
    : commit(state, [...others, change]);
}

export const removeChange = (state: EditState, index: number): EditState =>
  commit(
    state,
    state.changes.filter((_, at) => at !== index),
  );

export function undo(state: EditState): EditState {
  const previous = state.past.at(-1);
  return previous
    ? {
        ...state,
        changes: previous,
        past: state.past.slice(0, -1),
        future: [state.changes, ...state.future],
      }
    : state;
}

export function redo(state: EditState): EditState {
  const [next, ...future] = state.future;
  return next
    ? { ...state, changes: next, past: [...state.past, state.changes], future }
    : state;
}

export const reset = (state: EditState): EditState =>
  state.changes.length > 0 ? commit(state, []) : state;

/**
 * Moves the edits onto the build now shown: those whose file changed since
 * are dropped (their locations no longer mean the same element).
 */
export function rebase(
  state: EditState,
  hashes: Record<string, string>,
): { state: EditState; staleFiles: string[] } {
  const stale = new Set<string>();
  const changes = state.changes.filter((change) => {
    if (change.kind === "theme") {
      return true;
    }
    const path = parseLoc(change.loc)?.path ?? "";
    if (state.hashes[path] === hashes[path]) {
      return true;
    }
    stale.add(path);
    return false;
  });
  return {
    state:
      stale.size > 0
        ? { changes, past: [], future: [], hashes }
        : { ...state, hashes },
    staleFiles: [...stale],
  };
}

/** The inline declarations that preview the pending style changes. */
export function previewDeclarations(
  changes: Change[],
): [string, string, string][] {
  return changes.flatMap((change) =>
    change.kind === "style"
      ? [
          [
            change.loc,
            ...previewCss(change.property as EditProperty, change.value),
          ] as [string, string, string],
        ]
      : [],
  );
}

const storedSchema = z.object({
  changes: z.array(changeSchema).max(MAX_CHANGES),
  hashes: hashesSchema,
});

const storageKey = (chatId: string) => `hpt-edit:${chatId}`;

// Storage can be missing, full or blocked: editing still works without it.
export function saveState(
  chatId: string,
  state: EditState,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  try {
    if (state.changes.length === 0) {
      storage?.removeItem(storageKey(chatId));
      return;
    }
    const { changes, hashes } = state;
    storage?.setItem(storageKey(chatId), JSON.stringify({ changes, hashes }));
  } catch {
    // keep the edits in memory only
  }
}

export function loadState(
  chatId: string,
  storage: Storage | undefined = globalThis.localStorage,
): EditState | null {
  try {
    const raw = storage?.getItem(storageKey(chatId));
    const parsed = raw ? storedSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success
      ? { ...emptyState(parsed.data.hashes), changes: parsed.data.changes }
      : null;
  } catch {
    return null;
  }
}
