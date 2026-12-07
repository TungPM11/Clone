"use client";

import {
  AiMagicIcon,
  Cancel01Icon,
  Delete02Icon,
  TextAlignCenterIcon,
  TextAlignLeftIcon,
  TextAlignRightIcon,
  TextBoldIcon,
  TextItalicIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ENUM_VALUES } from "@/lib/visual-edit/properties";
import type { SelectedElement } from "@/lib/visual-edit/protocol";
import type { VisualEdit } from "../hooks/use-visual-edit";
import { styleControl } from "../lib/style-control";

const SIZES = [12, 14, 16, 18, 20, 24, 30, 36, 48, 60, 72].map((n) => `${n}px`);
const ALIGNMENTS: [value: string, icon: IconSvgElement][] = [
  ["left", TextAlignLeftIcon],
  ["center", TextAlignCenterIcon],
  ["right", TextAlignRightIcon],
];
const GAP = 8;
/** Room for the selection chip above the element. */
const CHIP = 22;

function Choice({
  control,
  options,
  className,
}: {
  control: ReturnType<typeof styleControl>;
  options: readonly string[];
  className: string;
}) {
  // The element's own value may not be one of the offered ones.
  const all = options.includes(control.value)
    ? options
    : [control.value, ...options].filter(Boolean);
  return (
    <Select
      value={control.value}
      onValueChange={control.onCommit}
      disabled={control.disabled}
    >
      <SelectTrigger aria-label={control.label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {all.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function IconButton({
  label,
  icon,
  pressed,
  disabled,
  onClick,
}: {
  label: string;
  icon: IconSvgElement;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      size="icon-sm"
      variant={pressed ? "secondary" : "ghost"}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      <HugeiconsIcon icon={icon} strokeWidth={2} />
    </Button>
  );
}

function Swatch({ control }: { control: ReturnType<typeof styleControl> }) {
  const hex = /^#[0-9a-f]{6}$/.test(control.value) ? control.value : "#000000";
  return (
    <input
      type="color"
      aria-label={control.label}
      title={control.label}
      key={control.value}
      defaultValue={hex}
      disabled={control.disabled}
      onBlur={(event) => {
        if (event.currentTarget.value !== hex) {
          control.onCommit(event.currentTarget.value);
        }
      }}
      className={cn(
        "size-7 shrink-0 cursor-pointer appearance-none rounded-full border bg-transparent p-0 disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0",
        // A checkerboard, not the picker's black, when there is no colour.
        control.value === "transparent" &&
          "bg-[length:8px_8px] bg-[repeating-conic-gradient(#999_0_25%,#fff_0_50%)] [&::-webkit-color-swatch]:opacity-0",
      )}
    />
  );
}

function StyleRow({
  edit,
  element,
  onDescribe,
}: {
  edit: VisualEdit;
  element: SelectedElement;
  onDescribe: () => void;
}) {
  const weight = styleControl(edit, "fontWeight", "Bold");
  const slant = styleControl(edit, "fontStyle", "Italic");
  const align = styleControl(edit, "textAlign", "Alignment");
  const at = ALIGNMENTS.findIndex(([value]) => value === align.value);
  const isBold = Number(weight.value) >= 600;
  const isItalic = slant.value === "italic";
  return (
    <div className="flex flex-wrap items-center gap-1 border-b p-1.5">
      <IconButton
        label="Describe a change"
        icon={AiMagicIcon}
        onClick={onDescribe}
      />
      <Choice
        control={styleControl(edit, "fontFamily", "Font")}
        options={ENUM_VALUES.fontFamily}
        className="w-20"
      />
      <Choice
        control={styleControl(edit, "fontSize", "Size")}
        options={SIZES}
        className="w-20"
      />
      <IconButton
        label="Bold"
        icon={TextBoldIcon}
        pressed={isBold}
        disabled={weight.disabled}
        onClick={() => weight.onCommit(isBold ? "400" : "700")}
      />
      <IconButton
        label="Italic"
        icon={TextItalicIcon}
        pressed={isItalic}
        disabled={slant.disabled}
        onClick={() => slant.onCommit(isItalic ? "normal" : "italic")}
      />
      <IconButton
        label="Alignment"
        icon={ALIGNMENTS[Math.max(at, 0)]?.[1] ?? TextAlignLeftIcon}
        disabled={align.disabled}
        onClick={() =>
          align.onCommit(ALIGNMENTS[(at + 1) % ALIGNMENTS.length]?.[0] ?? "")
        }
      />
      <Swatch control={styleControl(edit, "color", "Text color")} />
      <Swatch
        control={styleControl(edit, "backgroundColor", "Background color")}
      />
      <IconButton
        label="Delete element"
        icon={Delete02Icon}
        disabled={!edit.capabilities?.deletable}
        onClick={() => edit.add({ kind: "delete", loc: element.loc })}
      />
    </div>
  );
}

function Toolbar({
  edit,
  element,
  iframeRef,
}: {
  edit: VisualEdit;
  element: SelectedElement;
  iframeRef: RefObject<HTMLIFrameElement | null>;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [comment, setComment] = useState("");

  // Under the element, or above it when there is no room below.
  useLayoutEffect(() => {
    const bar = barRef.current;
    const frame = iframeRef.current;
    const host = bar?.offsetParent;
    if (!(bar && frame && host)) {
      return;
    }
    const inner = frame.getBoundingClientRect();
    const outer = host.getBoundingClientRect();
    const { rect } = element;
    const x = inner.left - outer.left + rect.left;
    const y = inner.top - outer.top + rect.top;
    const below = y + rect.height + GAP;
    const fits = below + bar.offsetHeight <= outer.height;
    const top = fits ? below : y - bar.offsetHeight - CHIP - GAP;
    const left = Math.min(x, outer.width - bar.offsetWidth - GAP);
    bar.style.top = `${host.scrollTop + Math.max(GAP, top)}px`;
    bar.style.left = `${host.scrollLeft + Math.max(GAP, left)}px`;
  });

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={`Quick edits for ${element.tag}`}
      className="absolute z-10 w-max max-w-[min(30rem,calc(100%-1rem))] rounded-xl border bg-popover text-popover-foreground shadow-lg"
    >
      <StyleRow
        edit={edit}
        element={element}
        onDescribe={() => inputRef.current?.focus()}
      />
      {edit.notes.map(
        (note, number) =>
          note.loc === element.loc &&
          note.index === element.index && (
            <div
              key={note.id}
              className="flex items-center gap-2 border-b py-0.5 pr-1.5 pl-3 text-xs"
            >
              <span className="min-w-0 flex-1 truncate" title={note.comment}>
                {number + 1} · {note.comment}
              </span>
              <IconButton
                label={`Remove comment ${number + 1}`}
                icon={Cancel01Icon}
                onClick={() => edit.removeNote(note.id)}
              />
            </div>
          ),
      )}
      <form
        className="flex items-center gap-2 p-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (comment.trim()) {
            edit.addNote(element, comment.trim());
            setComment("");
          }
        }}
      >
        <input
          ref={inputRef}
          aria-label="Describe a change"
          placeholder="Describe a change"
          value={comment}
          maxLength={500}
          onChange={(event) => setComment(event.target.value)}
          className="min-w-0 flex-1 bg-transparent px-2 text-xs outline-none placeholder:text-muted-foreground"
        />
        <Button type="submit" size="sm" disabled={!comment.trim()}>
          Add comment ⏎
        </Button>
      </form>
    </div>
  );
}

/** The quick actions floating next to the selected element. */
export function SelectionToolbar(props: {
  edit: VisualEdit;
  iframeRef: RefObject<HTMLIFrameElement | null>;
}) {
  const element = props.edit.selected;
  // A hidden element (a pending delete) has no box to sit next to.
  if (!(element && (element.rect.width || element.rect.height))) {
    return null;
  }
  return (
    <Toolbar
      key={`${element.loc}:${element.index}`}
      element={element}
      {...props}
    />
  );
}
