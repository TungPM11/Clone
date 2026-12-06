import { assertChatOwner } from "@/server/chats/ownership";
import { chatIdSchema } from "@/server/chats/schemas";
import { getBuildState } from "@/server/hpt/build-queue";
import { parseParam, requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { getChatPreviewTarget } from "@/server/preview/preview-url";

type Context = RouteContext<"/api/chats/[chatId]/preview-url">;

export const GET = handleRoute(
  "Preview URL error",
  "Failed to prepare the preview",
  async (_request: Request, { params }: Context) => {
    const userId = await requireUserId();
    const chatId = parseParam((await params).chatId, chatIdSchema);
    await assertChatOwner(chatId, userId);

    const preview = await getChatPreviewTarget(chatId, userId);
    const state = getBuildState(chatId);
    return Response.json({
      preview,
      // Lets the preview panel poll until a pending build has finished.
      building: state.status === "building",
      // A failed rebuild keeps the previous version served; the panel says so
      // and shows this log (host paths stripped and capped by the queue; the
      // client renders it as text).
      status: state.status,
      version: state.version,
      ...(state.log === undefined ? {} : { log: state.log }),
    });
  },
);
