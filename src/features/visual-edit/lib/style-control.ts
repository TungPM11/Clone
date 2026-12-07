import { toast } from "sonner";
import { type EditProperty, validateValue } from "@/lib/visual-edit/properties";
import type { VisualEdit } from "../hooks/use-visual-edit";

/** One style of the selected element: what it shows and how to change it. */
export function styleControl(
  edit: VisualEdit,
  property: EditProperty,
  label: string,
) {
  const element = edit.selected;
  const pending = edit.changes.findLast(
    (change) =>
      change.kind === "style" &&
      change.loc === element?.loc &&
      change.property === property,
  );
  const locked = edit.capabilities?.locked;
  return {
    label,
    value:
      pending?.kind === "style"
        ? pending.value
        : (element?.styles[property] ?? ""),
    disabled: !(element && locked) || locked.includes(property),
    onCommit: (next: string) => {
      if (validateValue(property, next) === null) {
        toast.error(`"${next}" is not a valid ${label.toLowerCase()}`);
      } else if (element) {
        edit.add({ kind: "style", loc: element.loc, property, value: next });
      }
    },
  };
}
