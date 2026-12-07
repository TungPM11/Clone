import {
  Cancel01Icon,
  Cursor01Icon,
  CursorPointer01Icon,
  FloppyDiskIcon,
  Move01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@/lib/utils";

const bar = "h-1.5 rounded-full bg-muted-foreground/30";

/** A drawing of a page with one element selected. Decoration only. */
export function EditMockup({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative flex flex-col gap-2 overflow-hidden rounded-lg border bg-background p-4",
        className,
      )}
    >
      <div className={cn(bar, "w-8")} />
      <div className="relative mt-2 w-fit border border-blue-600 px-1.5 py-0.5">
        <span className="absolute -top-2.5 -left-px h-2.5 w-4 bg-blue-600" />
        <span className="font-bold text-foreground text-sm">Fresh roast</span>
        <HugeiconsIcon
          icon={Cursor01Icon}
          className="absolute -right-2 -bottom-3 size-4 fill-foreground text-foreground"
        />
      </div>
      <div className={cn(bar, "mt-1 w-4/5")} />
      <div className={cn(bar, "w-3/5")} />
      <div className={cn(bar, "w-2/3")} />
    </div>
  );
}

const HINTS = [
  { icon: CursorPointer01Icon, action: "Click", rest: "to select element" },
  { icon: Move01Icon, action: "Ctrl/Alt + Drag", rest: "to move element" },
  { icon: Cancel01Icon, action: "Esc", rest: "to clear selection" },
  { icon: FloppyDiskIcon, action: "Saved", rest: "to the code as you edit" },
];

/** What the Edit tab shows while nothing is selected. */
export function EditIntro() {
  return (
    <div className="flex flex-col gap-5 p-4">
      <ul className="flex flex-col gap-3 text-muted-foreground text-xs">
        {HINTS.map(({ icon, action, rest }) => (
          <li key={action} className="flex items-center gap-2.5">
            <HugeiconsIcon icon={icon} strokeWidth={2} className="size-4" />
            <span>
              <strong className="font-medium text-foreground">{action}</strong>{" "}
              {rest}
            </span>
          </li>
        ))}
      </ul>
      <div className="rounded-xl bg-muted pt-4 pl-4">
        <EditMockup className="rounded-r-none rounded-b-none border-r-0 border-b-0" />
      </div>
    </div>
  );
}
