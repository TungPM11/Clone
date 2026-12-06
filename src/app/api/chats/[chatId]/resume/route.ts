import { authorizeChatRoute } from "@/server/chats/route-auth";
import { isGenerating } from "@/server/hpt/generation-registry";
import { HttpError } from "@/server/http/errors";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/resume">;

/**
 * HPT cannot re-attach to a running reply. `204` is what both clients treat as
 * "nothing to resume" (`V0Transport.reconnectToStream` returns null,
 * `consumeV0Response` returns early), so they show the saved messages. While a
 * reply is still running the answer is `409` with a readable message.
 */
export const POST = handleRoute(
  "Resume chat error",
  "Failed to resume the generation",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);

    if (isGenerating(chatId)) {
      throw new HttpError(
        409,
        "A reply is still being generated for this chat. Reload the page when it finishes to see it.",
      );
    }
    return new Response(null, { status: 204 });
  },
);
