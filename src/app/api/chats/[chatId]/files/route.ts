import { authorizeChatRoute } from "@/server/chats/route-auth";
import { updateFilesBodySchema } from "@/server/chats/schemas";
import { listFiles, replaceFiles } from "@/server/db/queries/hpt-store";
import { requestBuild } from "@/server/hpt/build-queue";
import { acquireGeneration } from "@/server/hpt/generation-registry";
import { type ProjectFile, validateProjectFiles } from "@/server/hpt/sandbox";
import { badRequestError } from "@/server/http/errors";
import { parseJsonBody } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

type Context = RouteContext<"/api/chats/[chatId]/files">;

export const GET = handleRoute(
  "Get files error",
  "Failed to load the code",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    return Response.json(await listFiles(chatId));
  },
);

/**
 * Applies the submitted edits on top of the stored files (`content: null`
 * deletes a file), validates the resulting project with the sandbox rules and
 * only then stores it. A violation stores nothing. Holds the chat's generation
 * slot meanwhile, so it never races a reply writing files (409 while busy).
 */
export const PATCH = handleRoute(
  "Update files error",
  "Failed to save your changes",
  async (request: Request, { params }: Context) => {
    const { chatId } = await authorizeChatRoute(request, params);
    const { files } = await parseJsonBody(request, updateFilesBodySchema);
    if (files.some((file) => (file.encoding ?? "utf8") !== "utf8")) {
      throw badRequestError("Only utf8 files are supported (no base64)");
    }

    // Duplicate paths in one request: the last one wins.
    const edits = new Map<string, string | null>();
    for (const file of files) {
      edits.set(file.path, file.content);
    }

    const slot = acquireGeneration(chatId);
    try {
      await mergeAndStore(chatId, edits);
    } finally {
      slot.release();
    }
    requestBuild(chatId);

    return Response.json({ messages: [] });
  },
);

async function mergeAndStore(
  chatId: string,
  edits: Map<string, string | null>,
): Promise<void> {
  const next = new Map<string, string>();
  for (const file of (await listFiles(chatId)).files) {
    next.set(file.path, file.content);
  }
  for (const [path, content] of edits) {
    if (content === null) {
      next.delete(path);
    } else {
      next.set(path, content);
    }
  }

  const project: ProjectFile[] = [...next].map(([path, content]) => ({
    path,
    content,
  }));
  const checked = validateProjectFiles(project);
  if (!checked.ok) {
    throw badRequestError(checked.error);
  }

  await replaceFiles(chatId, project);
}
