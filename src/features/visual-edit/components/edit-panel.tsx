"use client";

import {
  Layers01Icon,
  PaintBoardIcon,
  SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { VisualEdit } from "../hooks/use-visual-edit";
import { ConfirmDialog } from "./confirm-dialog";
import { EditIntro } from "./edit-intro";
import { LayersTree } from "./layers-tree";
import { StyleSections } from "./style-sections";
import { ThemeList } from "./theme-list";

const TABS = [
  { name: "Edit", icon: SlidersHorizontalIcon },
  { name: "Theme", icon: PaintBoardIcon },
  { name: "Layers", icon: Layers01Icon },
] as const;

function ContentField({ edit }: { edit: VisualEdit }) {
  const id = useId();
  const element = edit.selected;
  if (!element || element.text === null) {
    return null;
  }
  const original = element.text;
  const pending = edit.changes.findLast(
    (change) =>
      change.kind === "text" &&
      change.loc === element.loc &&
      change.original === original,
  );
  const value = pending?.kind === "text" ? pending.value : original;
  const editable = edit.capabilities?.text ?? false;
  return (
    <div className="flex flex-col gap-1 border-b px-3 py-3">
      <label
        htmlFor={id}
        className="font-medium text-muted-foreground text-xs uppercase"
      >
        Content
      </label>
      <Textarea
        id={id}
        key={`${element.loc}:${element.index}:${value}`}
        defaultValue={value}
        maxLength={2000}
        disabled={!editable}
        onBlur={(event) => {
          const next = event.currentTarget.value;
          if (next !== value) {
            edit.add({
              kind: "text",
              loc: element.loc,
              value: next,
              original,
            });
          }
        }}
      />
      {edit.capabilities && !editable && (
        <p className="text-muted-foreground text-xs">
          This text is built by the code. Ask for the change in the chat.
        </p>
      )}
    </div>
  );
}

function EditTab({ edit }: { edit: VisualEdit }) {
  const element = edit.selected;
  if (!element) {
    return <EditIntro />;
  }
  return (
    <>
      <p className="border-b px-3 py-2 text-xs">
        <span className="font-mono">{element.tag}</span>
        {element.count > 1 && (
          <span className="text-muted-foreground">
            {" "}
            · Style changes apply to {element.count} elements
          </span>
        )}
        {(edit.capabilities?.locked.length ?? 0) > 0 && (
          <span className="block text-muted-foreground">
            Greyed fields are set by the code. Ask for them in the chat.
          </span>
        )}
      </p>
      <ContentField edit={edit} />
      <StyleSections edit={edit} />
    </>
  );
}

function Actions({ edit }: { edit: VisualEdit }) {
  const element = edit.selected;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-t p-2">
      <Button
        size="sm"
        variant="ghost"
        onClick={edit.undo}
        disabled={!edit.canUndo}
      >
        Undo
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={edit.redo}
        disabled={!edit.canRedo}
      >
        Redo
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={!(element && edit.capabilities?.deletable)}
        onClick={() =>
          element && edit.add({ kind: "delete", loc: element.loc })
        }
      >
        Delete
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={edit.reset}
        disabled={!edit.hasChanges}
      >
        Reset
      </Button>
      <span
        role="status"
        className="ml-auto flex items-center gap-1 px-1 text-muted-foreground text-xs"
      >
        {edit.isSaving && <Spinner className="size-3.5" />}
        {edit.isSaving ? "Saving…" : edit.hasChanges && "Saved to code"}
      </span>
    </div>
  );
}

export function EditPanel({
  edit,
  onReload,
}: {
  edit: VisualEdit;
  onReload: () => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["name"]>("Edit");
  return (
    <aside
      aria-label="Visual editor"
      className="flex w-72 shrink-0 flex-col border-l bg-background"
    >
      <div
        role="tablist"
        aria-label="Editor"
        className="flex shrink-0 border-b"
      >
        {TABS.map(({ name, icon }) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => setTab(name)}
            className={cn(
              "flex flex-1 flex-col items-center gap-1 border-transparent border-b-2 py-2 text-muted-foreground text-xs",
              tab === name && "border-primary font-medium text-foreground",
            )}
          >
            <HugeiconsIcon icon={icon} strokeWidth={2} className="size-4" />
            {name}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "Edit" && <EditTab edit={edit} />}
        {tab === "Theme" && <ThemeList edit={edit} />}
        {tab === "Layers" && (
          <LayersTree
            nodes={edit.layers}
            selected={edit.selected}
            onSelect={edit.select}
          />
        )}
      </div>

      <Actions edit={edit} />

      <ConfirmDialog
        open={edit.staleFiles !== null}
        onClose={edit.dismissStale}
        title="The code changed"
        description={`${edit.staleFiles?.join(", ")} changed outside the editor, so that edit was not saved. Turn Edit off and on again to continue from the current code.`}
        cancel="Cancel"
        confirm="Reload preview"
        onConfirm={onReload}
      />
    </aside>
  );
}
