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
  reset,
  saveState,
  undo,
} from "../lib/changes";
import { loadNotes, MAX_NOTES, type Note, saveNotes } from "../lib/notes";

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

async function postEdits(url: string, state: EditState): Promise<SaveResult> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: state.changes, hashes: state.hashes }),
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
  const [isSaving, setIsSaving] = useState(false);
  const [staleFiles, setStaleFiles] = useState<string[] | null>(null);
  // After a save the old page keeps showing the edits until the new build.
  const keepPreviewRef = useRef(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const isDirty = state.changes.length > 0;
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
      markers: list.map(({ loc, index }) => ({ loc, index })),
    });

  const storeNotes = (list: Note[]) => {
    setNotes(list);
    saveNotes(chatId, list);
    sendNotes(list);
  };

  const store = (next: EditState) => {
    setState(next);
    saveState(chatId, next);
  };

  const update = (next: EditState) => {
    keepPreviewRef.current = false;
    store(next);
    sendChanges(next.changes);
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
    const stored = loadState(chatId);
    if (stored) {
      setState(stored);
      setIsOn(true);
    }
  }, [chatId]);

  useWindowEvent(
    "beforeunload",
    (event) => {
      event.preventDefault();
    },
    { enabled: isDirty },
  );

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
        toast.warning(
          `Dropped edits to files that changed: ${moved.staleFiles.join(", ")}`,
        );
      }
      store(moved.state);
      sendNotes(notes);
      if (!keepPreviewRef.current) {
        sendChanges(moved.state.changes);
      }
    }
  });

  /** Called when the frame (re)loads: starts the picker if editing is on. */
  const connect = () => {
    if (isOn) {
      keepPreviewRef.current = false;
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

  const close = () => {
    send({ type: "hpt-edit:disable" });
    setIsOn(false);
    setSelected(null);
    store(emptyState(state.hashes));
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

  const save = async () => {
    setIsSaving(true);
    const result = await postEdits(url, state);
    setIsSaving(false);
    const saved = !(result.staleFiles || result.error);
    if (result.staleFiles) {
      setStaleFiles(result.staleFiles);
    } else if (result.error) {
      toast.error(result.error);
    } else {
      keepPreviewRef.current = true;
      store(emptyState(state.hashes));
      setSelected(null);
      toast.success("Saved. Rebuilding the preview…");
      onSaved();
    }
    return saved;
  };

  return {
    isOn,
    isDirty,
    isSaving,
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
    save,
    notes,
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
    clearNotes: () => storeNotes([]),
    restoreNotes: storeNotes,
    add: (change: Change) => update(addChange(state, change)),
    undo: () => update(undo(state)),
    redo: () => update(redo(state)),
    reset: () => update(reset(state)),
    select: (loc: string, index: number) =>
      send({ type: "hpt-edit:select", loc, index }),
  };
}

export type VisualEdit = ReturnType<typeof useVisualEdit>;
