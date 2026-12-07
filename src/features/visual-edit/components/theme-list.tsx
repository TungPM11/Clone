"use client";

import { toast } from "sonner";
import { validateThemeValue } from "@/lib/visual-edit/properties";
import type { VisualEdit } from "../hooks/use-visual-edit";
import { ColorField, TextField } from "./property-fields";

/** Page-wide variables: colours, spacing, text sizes. */
export function ThemeList({ edit }: { edit: VisualEdit }) {
  return (
    <div className="flex flex-col gap-2 p-3">
      <p className="text-muted-foreground text-xs">
        Changes apply to the whole page.
      </p>
      {edit.theme.map(({ name, value }) => {
        const pending = edit.changes.findLast(
          (change) => change.kind === "theme" && change.name === name,
        );
        const props = {
          label: name.slice(2).replaceAll("-", " "),
          value: pending?.kind === "theme" ? pending.value : value,
          disabled: false,
          onCommit: (next: string) => {
            if (validateThemeValue(name, next) === null) {
              toast.error(`"${next}" is not a valid value`);
              return;
            }
            edit.add({ kind: "theme", name, value: next });
          },
        };
        return name.startsWith("--color-") ? (
          <ColorField key={name} {...props} />
        ) : (
          <TextField key={name} {...props} unit="rem" />
        );
      })}
    </div>
  );
}
