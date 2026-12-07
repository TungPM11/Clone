import "server-only";

import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { deleteChat } from "@/server/db/queries/hpt-store";
import { badRequestError, HttpError } from "@/server/http/errors";
import { requestBuild } from "./build-queue";
import { generateReply } from "./generate";
import { generationHub } from "./generation-hub";
import { checkModel, getContextChars } from "./model";
import { maxMessageChars } from "./prompt";
import { sweepStaleMessagesOnce } from "./stale-messages";
import { encodeEventStream, type HptStreamEvent } from "./stream-encoder";

/**
 * 400 when the message is longer than the context budget allows
 * (`maxMessageChars`): sent anyway, it would push out the project's files.
 */
export function assertMessageFits(
  message: string,
  budget: number = getContextChars(),
): void {
  const max = maxMessageChars(budget);
  if (message.length > max) {
    throw badRequestError(
      `Your message is too long for the local model: ${message.length} characters (max ${max}). Shorten it, or raise MODEL_CONTEXT_CHARS together with the model's context window.`,
    );
  }
}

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
 * Starts `generateReply` as a detached run (see `generationHub`) and answers
 * with the v0 event stream of a subscription to it. Errors on start (409 busy,
 * 404, database) are thrown as HTTP errors. The request's signal only detaches
 * this response: the generation goes on until it ends or the stop route or a
 * chat delete aborts it, as the v0 API behaved (the new-chat page aborts the
 * create request on purpose once it knows the chat id, then resumes).
 */
export async function streamReply(
  { chatId, message, newChat }: StreamReplyInput,
  signal: AbortSignal,
): Promise<Response> {
  await sweepStaleMessagesOnce();
  const events = generateReply(
    { chatId, message, newChat },
    { onFilesChanged: requestBuild },
  );
  const subscription = await generationHub.start(
    chatId,
    newChat ? deleteChatOnEarlyFailure(chatId, events) : events,
  );
  return encodeEventStream(subscription, signal);
}

/**
 * Re-attaches to a chat's running reply: replays its events from the first
 * (the `chat` snapshot) and follows it live. Null when no reply is running
 * (a reply a restart interrupted is marked `stopped` first).
 */
export async function resumeReply(
  chatId: string,
  signal: AbortSignal,
): Promise<Response | null> {
  await sweepStaleMessagesOnce();
  const subscription = generationHub.subscribeActive(chatId);
  return subscription ? encodeEventStream(subscription, signal) : null;
}
