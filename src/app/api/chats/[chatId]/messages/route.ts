import { isChatUuid } from "@/server/chats/ownership";
import { authorizeChatRoute } from "@/server/chats/route-auth";
import { listMessages } from "@/server/db/queries/hpt-store";
import { badRequestError } from "@/server/http/errors";
import { notAvailable } from "@/server/http/not-available";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/messages">;

export const maxDuration = 60;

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

// Replaced by the local-model generation route in a later task.
export const POST = handleRoute(
  "Send message error",
  "Failed to send the message",
  async (request: Request, { params }: Context) => {
    await authorizeChatRoute(request, params);
    return notAvailable();
  },
);
