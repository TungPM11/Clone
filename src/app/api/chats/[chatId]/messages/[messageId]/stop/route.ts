import { authorizeChatRoute } from "@/server/chats/route-auth";
import { messageIdSchema } from "@/server/chats/schemas";
import { stopGeneration } from "@/server/hpt/generation-registry";
import { parseParam } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/messages/[messageId]/stop">;

/**
 * Aborts the running generation of that message; the generation saves it as
 * `stopped`. Idempotent: `{ok: true}` also when nothing is running.
 */
export const POST = handleRoute(
  "Stop message error",
  "Failed to stop the generation",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    const messageId = parseParam((await params).messageId, messageIdSchema);

    stopGeneration(chatId, messageId);
    return Response.json({ ok: true });
  },
);
