import { z } from "zod";
import { EDIT_PROPERTIES, type EditProperty } from "./properties";

/**
 * Messages between the app and the picker in the preview iframe, and the
 * changes sent to the server. The iframe runs generated code on the same
 * origin as the picker, so everything it sends is untrusted data.
 */

export const MAX_TEXT_CHARS = 2_000;
export const MAX_LAYERS = 2_000;
export const MAX_CHANGES = 200;

const LOC =
  /^(src\/(?:(?!\.\.)[A-Za-z0-9_.@-]+\/)*(?!\.\.)[A-Za-z0-9_.@-]+):(\d{1,6}):(\d{1,6})$/;

export const locSchema = z.string().max(260).regex(LOC);

export function parseLoc(loc: string) {
  const match = LOC.exec(loc);
  if (!match) {
    return null;
  }
  return {
    path: match[1] as string,
    line: Number(match[2]),
    column: Number(match[3]),
  };
}

const text = z.string().max(MAX_TEXT_CHARS);

export const changeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("style"),
    loc: locSchema,
    property: z.enum(EDIT_PROPERTIES),
    value: z.string().max(64),
  }),
  z.object({
    kind: z.literal("text"),
    loc: locSchema,
    value: text,
    /** What the element showed, to find the string when it comes from data. */
    original: text,
  }),
  z.object({ kind: z.literal("delete"), loc: locSchema }),
  z.object({
    kind: z.literal("move"),
    loc: locSchema,
    /** A sibling element of the same file to land next to. */
    target: locSchema,
    position: z.enum(["before", "after"]),
  }),
  z.object({
    kind: z.literal("theme"),
    name: z.string().max(60),
    value: z.string().max(32),
  }),
]);

export type Change = z.infer<typeof changeSchema>;

export const hashesSchema = z.record(z.string().max(220), z.string().max(64));

const stylesSchema = z
  .record(z.string(), z.string().max(200))
  .transform((styles) => styles as Partial<Record<EditProperty, string>>);

const elementSchema = z.object({
  loc: locSchema,
  index: z.number().int().min(0),
  tag: z.string().max(40),
  text: text.nullable(),
  count: z.number().int().min(1),
  styles: stylesSchema,
  /** Where the element is, in the preview frame's own coordinates. */
  rect: z.object({
    top: z.number(),
    left: z.number(),
    width: z.number(),
    height: z.number(),
  }),
});

export type SelectedElement = z.infer<typeof elementSchema>;

export interface LayerNode {
  loc: string;
  index: number;
  tag: string;
  children: LayerNode[];
}

const layerSchema: z.ZodType<LayerNode> = z.lazy(() =>
  z.object({
    loc: locSchema,
    index: z.number().int().min(0),
    tag: z.string().max(40),
    children: z.array(layerSchema).max(MAX_LAYERS),
  }),
);

export const pickerMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hpt-edit:ready"), hashes: hashesSchema }),
  z.object({
    type: z.literal("hpt-edit:selected"),
    element: elementSchema.nullable(),
  }),
  z.object({
    type: z.literal("hpt-edit:moved"),
    loc: locSchema,
    target: locSchema,
    position: z.enum(["before", "after"]),
  }),
  z.object({
    type: z.literal("hpt-edit:layers"),
    tree: z.array(layerSchema).max(MAX_LAYERS),
  }),
  z.object({
    type: z.literal("hpt-edit:theme"),
    variables: z
      .array(z.object({ name: z.string().max(60), value: z.string().max(80) }))
      .max(200),
  }),
]);

export type PickerMessage = z.infer<typeof pickerMessageSchema>;

export type AppMessage =
  | { type: "hpt-edit:enable" }
  /** `keep`: the edits are saved, leave them on screen until the rebuild. */
  | { type: "hpt-edit:disable"; keep: boolean }
  /** Numbered markers for the comments, in order. */
  | {
      type: "hpt-edit:notes";
      markers: {
        loc: string;
        index: number;
        tag: string;
        text: string | null;
        comment: string;
      }[];
    }
  | { type: "hpt-edit:select"; loc: string | null; index: number }
  /** The whole list of pending changes, not an increment. */
  | {
      type: "hpt-edit:apply";
      changes: Change[];
      css: [loc: string, property: string, value: string][];
    };
