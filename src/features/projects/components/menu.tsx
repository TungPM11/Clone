"use client";

import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const NOT_YET = "Chưa có chức năng";

/** For buttons whose job has not been described yet. */
export const notYet = () => {
  toast.info(NOT_YET);
};

/** An item with neither `onSelect` nor `entries` is not built yet. */
export type MenuEntry =
  | "-"
  | {
      label: string;
      onSelect?: () => void;
      entries?: MenuEntry[];
      destructive?: boolean;
    };

function Entries({ entries }: { entries: MenuEntry[] }) {
  return entries.map((entry, index) => {
    if (entry === "-") {
      // biome-ignore lint/suspicious/noArrayIndexKey: menus are fixed lists
      return <DropdownMenuSeparator key={index} />;
    }
    if (entry.entries) {
      return (
        <DropdownMenuSub key={entry.label}>
          <DropdownMenuSubTrigger>{entry.label}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
            <Entries entries={entry.entries} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      );
    }
    return (
      <DropdownMenuItem
        key={entry.label}
        variant={entry.destructive ? "destructive" : "default"}
        onSelect={entry.onSelect ?? notYet}
      >
        {entry.label}
        {!entry.onSelect && (
          <DropdownMenuShortcut>chưa có</DropdownMenuShortcut>
        )}
      </DropdownMenuItem>
    );
  });
}

/** A button that opens a menu: "…" unless another trigger is given. */
export function ButtonMenu({
  label,
  entries,
  children,
}: {
  label: string;
  entries: MenuEntry[];
  children?: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {children ?? (
          <Button variant="ghost" size="icon-sm" aria-label={label}>
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <Entries entries={entries} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Opens the menu at the pointer on right click (or the menu key). */
export function ContextArea({
  entries,
  children,
}: {
  entries: MenuEntry[];
  children: ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut to the same actions the pages offer as buttons
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        setAt({ x: event.clientX, y: event.clientY });
      }}
    >
      {children}
      <DropdownMenu
        open={at !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAt(null);
          }
        }}
      >
        <DropdownMenuTrigger
          aria-hidden="true"
          tabIndex={-1}
          className="pointer-events-none fixed size-0"
          style={{ left: at?.x, top: at?.y }}
        />
        <DropdownMenuContent className="w-52">
          <Entries entries={entries} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
