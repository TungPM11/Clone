"use client";

import { ArrowDown01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { VisualEdit } from "../hooks/use-visual-edit";
import { describeChange, tagOf } from "../lib/describe-change";

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={label}
      onClick={onClick}
    >
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
    </Button>
  );
}

/**
 * The comments and quick edits waiting for the next chat message. Quick edits
 * are already in the code; comments are what the model is asked to do.
 */
export function PendingEdits({ edit }: { edit: VisualEdit }) {
  const [isOpen, setIsOpen] = useState(true);
  const items = [
    ...edit.notes.map((note) => ({
      key: note.id,
      label: note.comment,
      tag: note.tag,
      remove: () => edit.removeNote(note.id),
    })),
    ...edit.done.map((item) => ({
      key: item.key,
      label: item.label,
      tag: item.tag,
      remove: () => edit.removeDone(item.key),
    })),
    ...edit.changes.map((change, index) => ({
      key: `${index}:${describeChange(change)}`,
      label: describeChange(change),
      tag: change.kind === "theme" ? "theme" : tagOf(edit.layers, change.loc),
      remove: () => edit.removeChange(index),
    })),
  ];
  if (items.length === 0) {
    return null;
  }
  const title = `${items.length} design ${items.length === 1 ? "edit" : "edits"}`;
  return (
    <div className="mx-auto mb-1.5 flex w-full max-w-3xl flex-col gap-1 text-xs">
      {isOpen && (
        <ul
          aria-label="Design edits"
          className="max-h-40 overflow-auto rounded-lg border bg-card p-1"
        >
          {items.map((item, index) => (
            <li key={item.key} className="flex items-center gap-2 px-1">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-blue-600 font-semibold text-white">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate" title={item.label}>
                {item.label}
              </span>
              {item.tag && (
                <span className="rounded-full bg-muted px-2 font-mono text-muted-foreground">
                  {`<${item.tag}>`}
                </span>
              )}
              <Remove
                label={`Remove design edit ${index + 1}`}
                onClick={item.remove}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2 rounded-lg border bg-card px-2 py-1">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((open) => !open)}
          className="flex flex-1 items-center gap-2 text-left"
        >
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            strokeWidth={2}
            className={cn("size-4", !isOpen && "-rotate-90")}
          />
          {title}
          <span className="text-muted-foreground">
            · sent with your message
          </span>
        </button>
        <Remove label="Remove all design edits" onClick={edit.removeAll} />
      </div>
    </div>
  );
}
