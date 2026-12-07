"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export interface Command {
  key: string;
  label: string;
  group: string;
  run: () => void;
  /** Stays listed whatever is typed. */
  always?: boolean;
}

interface CommandDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  placeholder: string;
  commands: Command[];
}

function CommandList({
  onOpenChange,
  title,
  placeholder,
  commands,
}: CommandDialogProps) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = commands.filter(
    (command) => command.always || command.label.toLowerCase().includes(wanted),
  );
  const run = (command: Command) => {
    onOpenChange(false);
    command.run();
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{placeholder}</DialogDescription>
        </DialogHeader>
        <Input
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const match = shown.find((command) => !command.always) ?? shown[0];
            if (event.key === "Enter" && match) {
              run(match);
            }
          }}
          className="mt-6"
        />
        <div className="max-h-72 overflow-y-auto">
          {shown.map((command, index) => (
            <div key={command.key}>
              {command.group !== shown[index - 1]?.group && (
                <p className="px-2 pt-2 pb-1 text-muted-foreground text-xs">
                  {command.group}
                </p>
              )}
              <button
                type="button"
                onClick={() => run(command)}
                className="w-full truncate rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent"
              >
                {command.label}
              </button>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A searchable list of things to do or go to. */
export function CommandDialog(props: CommandDialogProps) {
  return props.open ? <CommandList {...props} /> : null;
}
