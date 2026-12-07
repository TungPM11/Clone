import { z } from "zod";
import {
  MAX_ATTACHMENT_URL_LENGTH,
  MAX_ATTACHMENTS,
  MAX_PROMPT_LENGTH,
  MAX_TOTAL_ATTACHMENT_URL_LENGTH,
} from "@/lib/prompt-limits";
import {
  changeSchema,
  hashesSchema,
  MAX_CHANGES,
} from "@/lib/visual-edit/protocol";

export const chatIdSchema = z
  .string({ error: "Chat ID is required" })
  .regex(/^[A-Za-z0-9_-]{1,128}$/, "Invalid chat ID");

export const messageIdSchema = z
  .string({ error: "Message ID is required" })
  .regex(/^[A-Za-z0-9_-]{1,128}$/, "Invalid message ID");

const attachmentSchema = z.object({
  url: z
    .string()
    .max(MAX_ATTACHMENT_URL_LENGTH, "Attachment is too large")
    .refine(
      (url) => url.startsWith("https://") || url.startsWith("data:"),
      "Attachments must be HTTPS or data URLs",
    ),
});

// `attachments` (pasted images) are validated but ignored: the local model is
// text-only. The model itself is configured on the server (MODEL_NAME).
const promptFields = {
  message: z
    .string({ error: "Message is required" })
    .trim()
    .min(1, "Message is required")
    .max(MAX_PROMPT_LENGTH, "Message is too long"),
  attachments: z
    .array(attachmentSchema)
    .max(MAX_ATTACHMENTS, `Attach up to ${MAX_ATTACHMENTS} files`)
    .refine(
      (attachments) =>
        attachments.reduce((total, { url }) => total + url.length, 0) <=
        MAX_TOTAL_ATTACHMENT_URL_LENGTH,
      "Attachments are too large in total",
    )
    .optional(),
};

export const createChatBodySchema = z.object(promptFields);

export const sendMessageBodySchema = z.object(promptFields);

// Only the title is editable; unknown keys (e.g. a v0-era `privacy`) are
// stripped. Every chat is private to its owner.
export const updateChatBodySchema = z.object({
  title: z
    .string({ error: "Chat name is required" })
    .trim()
    .min(1, "Chat name is required")
    .max(200),
});

export const projectIdSchema = z.uuid("Invalid project ID");

export const projectBodySchema = z.object({
  name: z
    .string({ error: "Project name is required" })
    .trim()
    .min(1, "Project name is required")
    .max(80, "Project name is too long"),
});

/** Moves a chat into a project, or back to the drafts. */
export const chatProjectBodySchema = z.object({
  projectId: projectIdSchema.nullable(),
});

export const updateFilesBodySchema = z.object({
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(500),
        content: z.string().max(2_000_000).nullable(),
        encoding: z.enum(["utf8", "base64"]).optional(),
      }),
    )
    .min(1, "No files to update")
    .max(100, "Update at most 100 files at once"),
});

export const visualEditBodySchema = z.object({
  /** Every edit made on this build so far; empty after undoing them all. */
  changes: z.array(changeSchema).max(MAX_CHANGES),
  hashes: hashesSchema,
  /** Set when editing ends: rebuild the preview. */
  build: z.boolean().default(false),
});
