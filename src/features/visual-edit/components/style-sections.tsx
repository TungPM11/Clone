"use client";

import { toast } from "sonner";
import {
  BOX_SIDES,
  type EditProperty,
  ENUM_VALUES,
  validateValue,
} from "@/lib/visual-edit/properties";
import type { VisualEdit } from "../hooks/use-visual-edit";
import { ChoiceField, ColorField, TextField } from "./property-fields";

type Field = {
  property: EditProperty;
  label: string;
  unit?: string;
};

const box = (kind: "margin" | "padding"): Field[] =>
  BOX_SIDES.map((side) => ({
    property: `${kind}${side}`,
    label: `${kind === "margin" ? "Margin" : "Padding"} ${side.toLowerCase()}`,
    unit: "px",
  }));

const SECTIONS: { title: string; fields: Field[] }[] = [
  {
    title: "Typography",
    fields: [
      { property: "fontFamily", label: "Font" },
      { property: "fontSize", label: "Size", unit: "px" },
      { property: "fontWeight", label: "Weight" },
      { property: "fontStyle", label: "Style" },
      { property: "lineHeight", label: "Line height" },
      { property: "letterSpacing", label: "Letter spacing", unit: "em" },
      { property: "textAlign", label: "Alignment" },
      { property: "textTransform", label: "Case" },
      { property: "textDecoration", label: "Decoration" },
    ],
  },
  { title: "Color", fields: [{ property: "color", label: "Text" }] },
  {
    title: "Background",
    fields: [{ property: "backgroundColor", label: "Color" }],
  },
  {
    title: "Layout",
    fields: [
      { property: "display", label: "Display" },
      { property: "width", label: "Width", unit: "px" },
      { property: "height", label: "Height", unit: "px" },
      ...box("margin"),
      ...box("padding"),
    ],
  },
  {
    title: "Border",
    fields: [
      { property: "borderColor", label: "Color" },
      { property: "borderStyle", label: "Style" },
      { property: "borderWidth", label: "Width", unit: "px" },
    ],
  },
  {
    title: "Appearance",
    fields: [
      { property: "opacity", label: "Opacity (%)" },
      { property: "borderRadius", label: "Corner radius", unit: "px" },
    ],
  },
  { title: "Shadow", fields: [{ property: "boxShadow", label: "Shadow" }] },
];

function StyleField({
  edit,
  field: { property, label, unit },
}: {
  edit: VisualEdit;
  field: Field;
}) {
  const element = edit.selected;
  if (!element) {
    return null;
  }
  const pending = edit.changes.findLast(
    (change) =>
      change.kind === "style" &&
      change.loc === element.loc &&
      change.property === property,
  );
  const value =
    pending?.kind === "style"
      ? pending.value
      : (element.styles[property] ?? "");
  const locked = edit.capabilities?.locked;
  const props = {
    label,
    value,
    disabled: !locked || locked.includes(property),
    onCommit: (next: string) => {
      if (validateValue(property, next) === null) {
        toast.error(`"${next}" is not a valid ${label.toLowerCase()}`);
        return;
      }
      edit.add({ kind: "style", loc: element.loc, property, value: next });
    },
  };
  if (property in ENUM_VALUES) {
    return (
      <ChoiceField
        {...props}
        options={ENUM_VALUES[property as keyof typeof ENUM_VALUES]}
      />
    );
  }
  if (/color/i.test(property)) {
    return (
      <ColorField
        {...props}
        allowTransparent={property === "backgroundColor"}
      />
    );
  }
  return <TextField {...props} unit={unit} />;
}

export function StyleSections({ edit }: { edit: VisualEdit }) {
  const element = edit.selected;
  if (!element) {
    return null;
  }
  return SECTIONS.map((section) => (
    <fieldset key={section.title} className="border-b px-3 py-3">
      <legend className="float-left mb-2 w-full font-medium text-muted-foreground text-xs uppercase">
        {section.title}
      </legend>
      <div className="clear-both grid grid-cols-2 gap-2">
        {section.fields.map((field) => (
          <StyleField
            key={`${element.loc}:${element.index}:${field.property}`}
            edit={edit}
            field={field}
          />
        ))}
      </div>
    </fieldset>
  ));
}
