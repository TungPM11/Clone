import { locSchema, MAX_TEXT_CHARS } from "@/lib/visual-edit/protocol";
import { authorizeChatRoute } from "@/server/chats/route-auth";
import { visualEditBodySchema } from "@/server/chats/schemas";
import { requestBuild } from "@/server/hpt/build-queue";
import { acquireGeneration } from "@/server/hpt/generation-registry";
import { badRequestError } from "@/server/http/errors";
import { parseJsonBody, parseParam } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import {
  endEditSession,
  loadEditable,
  saveVisualEdits,
} from "@/server/visual-edit/save";
import { inspectElement } from "@/server/visual-edit/source-edit";

type Context = RouteContext<"/api/chats/[chatId]/visual-edit">;

/** What the editor may change on one element. */
export const GET = handleRoute(
  "Inspect element error",
  "Failed to inspect the element",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    const query = new URL(request.url).searchParams;
    const loc = parseParam(query.get("loc"), locSchema);
    const original = query.get("original");
    if (original !== null && original.length > MAX_TEXT_CHARS) {
      throw badRequestError("The text is too long");
    }
    return Response.json(
      inspectElement(await loadEditable(chatId), loc, original),
    );
  },
);

export const POST = handleRoute(
  "Visual edit error",
  "Failed to save your edits",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    const { changes, hashes, build } = await parseJsonBody(
      request,
      visualEditBodySchema,
    );

    const slot = acquireGeneration(chatId);
    let staleFiles: string[];
    try {
      staleFiles = await saveVisualEdits(chatId, changes, hashes);
    } finally {
      slot.release();
    }
    if (staleFiles.length > 0) {
      return Response.json(
        {
          error: "The code changed since this preview was built.",
          staleFiles,
        },
        { status: 409 },
      );
    }
    if (build) {
      endEditSession(chatId);
      requestBuild(chatId);
    }
    return Response.json({});
  },
);
