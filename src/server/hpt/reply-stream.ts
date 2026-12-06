import "server-only";

import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { deleteChat } from "@/server/db/queries/hpt-store";
import { HttpError } from "@/server/http/errors";
import { requestBuild } from "./build-queue";
import { generateReply } from "./generate";
import { checkModel } from "./model";
import { startEventStream } from "./start-stream";
import type { HptStreamEvent } from "./stream-encoder";

/** 503 `model_unavailable` when the model server is down or lacks the model. */
export async function assertModelAvailable(): Promise<void> {
  const check = await checkModel();
  if (!check.ok) {
    throw new HttpError(503, check.message, API_ERROR_CODES.modelUnavailable);
  }
}

/**
 * Deletes a just-created chat when the generation fails before the user's
 * message was saved (the first parts chunk follows that save), so a failed
 * start never leaves an empty chat behind.
 */
async function* deleteChatOnEarlyFailure(
  chatId: string,
  source: AsyncIterable<HptStreamEvent>,
): AsyncGenerator<HptStreamEvent> {
  let saved = false;
  try {
    for await (const event of source) {
      if ((event as { object: string }).object === "message.parts.chunk") {
        saved = true;
      }
      yield event;
    }
  } catch (error) {
    if (!saved) {
      await deleteChat(chatId).catch((deleteError: unknown) => {
        console.error("Failed to delete the empty chat:", deleteError);
      });
    }
    throw error;
  }
}

export interface StreamReplyInput {
  chatId: string;
  message: string;
  /** The chat was created by this request: name it, delete it on early failure. */
  newChat?: boolean;
}

/**
 * Runs `generateReply` for the request and answers with the v0 event stream.
 * Errors on start (409 busy, 404, database) are thrown as HTTP errors; the
 * request's signal (client gone) stops the generation.
 */
export function streamReply(
  { chatId, message, newChat }: StreamReplyInput,
  signal: AbortSignal,
): Promise<Response> {
  const events = generateReply(
    { chatId, message, newChat, signal },
    { onFilesChanged: requestBuild },
  );
  return startEventStream(
    newChat ? deleteChatOnEarlyFailure(chatId, events) : events,
    signal,
  );
}
