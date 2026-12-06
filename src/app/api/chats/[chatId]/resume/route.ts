import { authorizeChatRoute } from "@/server/chats/route-auth";
import { resumeReply } from "@/server/hpt/reply-stream";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/resume">;

// A resumed reply may stream for minutes, like the create/send routes.
export const maxDuration = 300;

/**
 * Re-attaches to the chat's running reply: the stream replays it from its
 * first event (the `chat` snapshot) and then follows it live. When no reply is
 * running (none started, or it already finished: the saved messages are the
 * truth then) the answer is `204`, which both clients treat as "nothing to
 * resume" (`V0Transport.reconnectToStream` returns null, `consumeV0Response`
 * returns early).
 */
export const POST = handleRoute(
  "Resume chat error",
  "Failed to resume the generation",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    return (
      (await resumeReply(chatId, request.signal)) ??
      new Response(null, { status: 204 })
    );
  },
);
