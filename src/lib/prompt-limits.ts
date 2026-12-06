/**
 * Hard cap on a message (composer maxLength and request schema). The server
 * also rejects messages over maxMessageChars(MODEL_CONTEXT_CHARS) with a 400
 * that states that lower maximum (src/server/hpt/prompt.ts).
 */
export const MAX_PROMPT_LENGTH = 30_000;
export const MAX_ATTACHMENTS = 5;
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACHMENT_URL_LENGTH = 1_500_000;
export const MAX_TOTAL_ATTACHMENT_URL_LENGTH = 3_500_000;
