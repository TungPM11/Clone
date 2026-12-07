"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface FieldProps {
  label: string;
  value: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}

function Labelled({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </label>
      {children}
    </div>
  );
}

/** A text box that commits on Enter or blur; `unit` completes bare numbers. */
export function TextField({
  label,
  value,
  unit = "",
  disabled,
  onCommit,
}: FieldProps & { unit?: string }) {
  const id = useId();
  const commit = (input: HTMLInputElement) => {
    const typed = input.value.trim();
    const next = /^-?\d*\.?\d+$/.test(typed) ? `${typed}${unit}` : typed;
    if (next !== value) {
      onCommit(next);
    }
  };
  return (
    <Labelled id={id} label={label}>
      <Input
        id={id}
        // Remounts when the page reports a new value.
        key={value}
        defaultValue={value}
        disabled={disabled}
        onBlur={(event) => commit(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commit(event.currentTarget);
          }
        }}
      />
    </Labelled>
  );
}

export function ChoiceField({
  label,
  value,
  options,
  disabled,
  onCommit,
}: FieldProps & { options: readonly string[] }) {
  const id = useId();
  return (
    <Labelled id={id} label={label}>
      <Select
        value={options.includes(value) ? value : ""}
        onValueChange={onCommit}
        disabled={disabled}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={value || "—"} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Labelled>
  );
}

export function ColorField({
  label,
  value,
  disabled,
  onCommit,
  allowTransparent = false,
}: FieldProps & { allowTransparent?: boolean }) {
  const id = useId();
  const hex = /^#[0-9a-f]{6}$/.test(value) ? value : "#000000";
  return (
    <Labelled id={id} label={label}>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="color"
          key={value}
          defaultValue={hex}
          disabled={disabled}
          onBlur={(event) => {
            if (event.currentTarget.value !== hex) {
              onCommit(event.currentTarget.value);
            }
          }}
          className="h-8 w-10 shrink-0 cursor-pointer rounded border bg-transparent disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span className="truncate font-mono text-muted-foreground text-xs">
          {value}
        </span>
        {allowTransparent && value !== "transparent" && (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => onCommit("transparent")}
          >
            None
          </Button>
        )}
      </div>
    </Labelled>
  );
}
