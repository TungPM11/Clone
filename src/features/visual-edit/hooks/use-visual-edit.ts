"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { chatUrls } from "@/features/chat/lib/chat-api";
import { useWindowEvent } from "@/hooks/use-window-event";
import { requestJson } from "@/lib/http-client";
import {
  type AppMessage,
  type Change,
  type LayerNode,
  pickerMessageSchema,
  type SelectedElement,
} from "@/lib/visual-edit/protocol";
import type { Capabilities } from "@/server/visual-edit/source-edit";
import {
  addChange,
  type EditState,
  emptyState,
  loadState,
  previewDeclarations,
  rebase,
  redo,
  removeChange,
  reset,
  saveState,
  undo,
} from "../lib/changes";
import { mergeDone, toDone } from "../lib/describe-change";
import {
  type Done,
  loadDone,
  loadNotes,
  MAX_NOTES,
  type Note,
  saveDone,
  saveNotes,
} from "../lib/notes";

export interface ThemeVariable {
  name: string;
  value: string;
}

interface SaveResult {
  error?: string;
  staleFiles?: string[];
}

const SAVE_FAILED = "Failed to save your edits";

function frameOrigin(frame: HTMLIFrameElement | null): string | null {
  return frame?.src ? new URL(frame.src).origin : null;
}

async function postEdits(
  url: string,
  state: EditState,
  build: boolean,
): Promise<SaveResult> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        changes: state.changes,
        hashes: state.hashes,
        build,
      }),
    });
    if (response.ok) {
      return {};
    }
    const body = (await response.json().catch(() => ({}))) as SaveResult;
    return {
      staleFiles: body.staleFiles,
      error: body.error ?? SAVE_FAILED,
    };
  } catch {
    return { error: SAVE_FAILED };
  }
}

/** The state of edit mode and the conversation with the preview's picker. */
export function useVisualEdit({
  chatId,
  revision,
  iframeRef,
  onSaved,
}: {
  chatId: string;
  revision: number;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  onSaved: () => void;
}) {
  const url = `${chatUrls.chat(chatId)}/visual-edit`;
  const [isOn, setIsOn] = useState(false);
  const [selected, setSelected] = useState<SelectedElement | null>(null);
  const [layers, setLayers] = useState<LayerNode[]>([]);
  const [theme, setTheme] = useState<ThemeVariable[]>([]);
  const [state, setState] = useState<EditState>(() => emptyState());
  const [saving, setSaving] = useState(0);
  const [staleFiles, setStaleFiles] = useState<string[] | null>(null);
  // Saves run one after another, in the order the edits were made.
  const queueRef = useRef(Promise.resolve());
  const [notes, setNotes] = useState<Note[]>([]);
  const [done, setDone] = useState<Done[]>([]);
  /** The code differs from the build on screen: do not reload under it. */
  const hasChanges = state.changes.length > 0;
  // For what runs after an await, when `state` may be out of date.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const send = (message: AppMessage) => {
    const frame = iframeRef.current;
    const origin = frameOrigin(frame);
    if (origin) {
      frame?.contentWindow?.postMessage(message, origin);
    }
  };

  const sendChanges = (changes: Change[]) =>
    send({
      type: "hpt-edit:apply",
      changes,
      css: previewDeclarations(changes),
    });

  const sendNotes = (list: Note[]) =>
    send({
      type: "hpt-edit:notes",
      markers: list.map(({ loc, index, tag, text, comment }) => ({
        loc,
        index,
        tag,
        text,
        comment,
      })),
    });

  const storeNotes = (list: Note[]) => {
    setNotes(list);
    saveNotes(chatId, list);
    sendNotes(list);
  };

  const storeDone = (list: Done[]) => {
    setDone(list);
    saveDone(chatId, list);
  };

  /** The waiting quick edits, with those of the session still open. */
  const allDone = () =>
    mergeDone(
      done,
      state.changes.map((change) => toDone(change, layers)),
    );

  const store = (next: EditState) => {
    setState(next);
    saveState(chatId, next);
  };

  /** Writes the whole list to the code; on refusal goes back to `previous`. */
  const persist = (next: EditState, previous: EditState, build = false) => {
    setSaving((count) => count + 1);
    queueRef.current = queueRef.current.then(async () => {
      const result = await postEdits(url, next, build);
      setSaving((count) => count - 1);
      if (result.staleFiles) {
        setStaleFiles(result.staleFiles);
      } else if (result.error) {
        toast.error(result.error);
        if (!build) {
          store(previous);
          sendChanges(previous.changes);
        }
      } else {
        onSaved();
      }
    });
    return queueRef.current;
  };

  const update = (next: EditState) => {
    if (next === state) {
      return;
    }
    store(next);
    sendChanges(next.changes);
    persist(next, state);
  };

  /** A drag on the page: kept only if the code can express it. */
  const move = async (change: Extract<Change, { kind: "move" }>) => {
    const found = await requestJson<Capabilities>(
      `${url}?${new URLSearchParams({ loc: change.loc })}`,
    ).catch(() => null);
    if (found?.siblings.includes(change.target)) {
      update(addChange(stateRef.current, change));
    } else {
      toast.error("That element cannot move there. Ask for it in the chat.");
    }
  };

  // Edits left over from before a navigation: bring edit mode back with them.
  useEffect(() => {
    setNotes(loadNotes(chatId));
    setDone(loadDone(chatId));
    const stored = loadState(chatId);
    if (stored) {
      setState(stored);
      setIsOn(true);
    }
  }, [chatId]);

  useWindowEvent("message", (event) => {
    const frame = iframeRef.current;
    if (
      !isOn ||
      event.source !== frame?.contentWindow ||
      event.origin !== frameOrigin(frame)
    ) {
      return;
    }
    const parsed = pickerMessageSchema.safeParse(event.data);
    if (!parsed.success) {
      return;
    }
    const message = parsed.data;
    if (message.type === "hpt-edit:selected") {
      setSelected(message.element);
    } else if (message.type === "hpt-edit:layers") {
      setLayers(message.tree);
    } else if (message.type === "hpt-edit:theme") {
      setTheme(message.variables);
    } else if (message.type === "hpt-edit:moved") {
      const { loc, target, position } = message;
      move({ kind: "move", loc, target, position });
    } else {
      const moved = rebase(state, message.hashes);
      if (moved.staleFiles.length > 0) {
        toast.info("The preview was rebuilt: undo starts again from here.");
      }
      store(moved.state);
      sendNotes(notes);
      sendChanges(moved.state.changes);
    }
  });

  /** Called when the frame (re)loads: starts the picker if editing is on. */
  const connect = () => {
    if (isOn) {
      send({ type: "hpt-edit:enable" });
    }
  };

  useEffect(() => {
    const frame = iframeRef.current;
    const origin = frameOrigin(frame);
    if (isOn && origin) {
      frame?.contentWindow?.postMessage({ type: "hpt-edit:enable" }, origin);
    }
  }, [isOn, iframeRef]);

  /** Ends editing; the preview is rebuilt if the code changed. */
  const close = () => {
    send({ type: "hpt-edit:disable", keep: hasChanges });
    setIsOn(false);
    setSelected(null);
    storeDone(allDone());
    store(emptyState(state.hashes));
    return hasChanges ? persist(state, state, true) : queueRef.current;
  };

  const { data: capabilities } = useSWR(
    isOn && selected ? [url, selected.loc, selected.text, revision] : null,
    ([base, loc, text]) => {
      const query = new URLSearchParams({ loc });
      if (text !== null) {
        query.set("original", text);
      }
      return requestJson<Capabilities>(`${base}?${query}`);
    },
  );

  return {
    isOn,
    hasChanges,
    isSaving: saving > 0,
    selected,
    capabilities,
    layers,
    theme,
    changes: state.changes,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    staleFiles,
    dismissStale: () => setStaleFiles(null),
    open: () => setIsOn(true),
    close,
    connect,
    notes,
    done,
    removeDone: (key: string) =>
      storeDone(done.filter((item) => item.key !== key)),
    /**
     * Empties the waiting list into a chat message. Editing ends first when
     * the code changed, so the preview can show what the reply builds.
     */
    takeForSend: () => {
      const taken = { notes, done: allDone() };
      const saved = hasChanges ? close() : queueRef.current;
      storeNotes([]);
      storeDone([]);
      return { ...taken, saved };
    },
    addNote: (element: SelectedElement, comment: string) => {
      if (notes.length >= MAX_NOTES) {
        toast.error("Send or remove some comments first.");
        return;
      }
      const { loc, index, tag, text } = element;
      const id = `${Date.now()}-${notes.length}`;
      storeNotes([...notes, { id, loc, index, tag, text, comment }]);
    },
    removeNote: (id: string) =>
      storeNotes(notes.filter((note) => note.id !== id)),
    add: (change: Change) => update(addChange(state, change)),
    undo: () => update(undo(state)),
    redo: () => update(redo(state)),
    reset: () => update(reset(state)),
    removeChange: (index: number) => update(removeChange(state, index)),
    /** Takes back the open session's quick edits and empties the waiting list. */
    removeAll: () => {
      update(reset(state));
      storeNotes([]);
      storeDone([]);
    },
    select: (loc: string, index: number) =>
      send({ type: "hpt-edit:select", loc, index }),
  };
}

export type VisualEdit = ReturnType<typeof useVisualEdit>;
