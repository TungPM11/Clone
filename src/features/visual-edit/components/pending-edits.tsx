"use client";

import { ArrowDown01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { VisualEdit } from "../hooks/use-visual-edit";
import { describeChange } from "../lib/notes";

const ROW =
  "flex items-center gap-2 rounded-lg border bg-card px-2 py-1 text-xs";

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

/** What will go with the next message: comments and unsaved quick edits. */
export function PendingEdits({ edit }: { edit: VisualEdit }) {
  const [isOpen, setIsOpen] = useState(false);
  const count = edit.changes.length;
  if (edit.notes.length === 0 && count === 0) {
    return null;
  }
  return (
    <div className="mx-auto mb-1.5 flex max-h-48 w-full max-w-3xl flex-col gap-1 overflow-auto">
      {edit.notes.map((note, index) => (
        <div key={note.id} className={ROW}>
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-blue-600 font-semibold text-white">
            {index + 1}
          </span>
          <span className="min-w-0 flex-1 truncate" title={note.comment}>
            {note.comment}
          </span>
          <span className="rounded-full bg-muted px-2 font-mono text-muted-foreground">
            {`<${note.tag}>`}
          </span>
          <Remove
            label={`Remove comment ${index + 1}`}
            onClick={() => edit.removeNote(note.id)}
          />
        </div>
      ))}
      {count > 0 && (
        <div className="rounded-lg border bg-card text-xs">
          <div className="flex items-center gap-2 px-2 py-1">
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
              {count} design {count === 1 ? "edit" : "edits"}
            </button>
            <Remove label="Discard design edits" onClick={edit.reset} />
          </div>
          {isOpen && (
            <ul className="flex flex-col gap-1 border-t px-8 py-2 text-muted-foreground">
              {edit.changes.map((change, index) => (
                // The list is only appended to or replaced as a whole.
                // biome-ignore lint/suspicious/noArrayIndexKey: no id on a change
                <li key={index} className="truncate">
                  {describeChange(change)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
