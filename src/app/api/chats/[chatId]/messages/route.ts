import { isChatUuid } from "@/server/chats/ownership";
import { authorizeChatRoute } from "@/server/chats/route-auth";
import { sendMessageBodySchema } from "@/server/chats/schemas";
import { listMessages } from "@/server/db/queries/hpt-store";
import {
  assertMessageFits,
  assertModelAvailable,
  streamReply,
} from "@/server/hpt/reply-stream";
import { sweepStaleMessagesOnce } from "@/server/hpt/stale-messages";
import { badRequestError } from "@/server/http/errors";
import { parseJsonBody } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/messages">;

// Local models are slow: a reply may stream for minutes.
export const maxDuration = 300;

const INVALID_CURSOR = "Invalid cursor";

/** Cursors are opaque base64url("<epoch ms>|<message uuid>"); reject anything else. */
function assertValidCursor(cursor: string): void {
  const [ms, id, ...rest] = Buffer.from(cursor, "base64url")
    .toString()
    .split("|");
  if (
    rest.length > 0 ||
    !/^\d{1,16}$/.test(ms ?? "") ||
    !isChatUuid(id ?? "")
  ) {
    throw badRequestError(INVALID_CURSOR);
  }
}

export const GET = handleRoute(
  "List messages error",
  "Failed to load messages",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    const searchParams = new URL(request.url).searchParams;
    const limit = Number(searchParams.get("limit") ?? 50);
    const cursor = searchParams.get("cursor");

    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw badRequestError("limit must be between 1 and 100");
    }
    if (cursor) {
      assertValidCursor(cursor);
    }
    // A reply a restart interrupted must not show as still streaming.
    await sweepStaleMessagesOnce();

    try {
      return Response.json(await listMessages(chatId, { limit, cursor }));
    } catch (error) {
      if (error instanceof Error && error.message === INVALID_CURSOR) {
        throw badRequestError(INVALID_CURSOR);
      }
      throw error;
    }
  },
);

// `attachments` are accepted but ignored: the local
// model is text-only and configured on the server.
export const POST = handleRoute(
  "Send message error",
  "Failed to send the message",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    const { message } = await parseJsonBody(request, sendMessageBodySchema);
    assertMessageFits(message);
    await assertModelAvailable();

    return streamReply({ chatId, message }, request.signal);
  },
);
