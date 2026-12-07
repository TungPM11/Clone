import { authorizeChatRoute } from "@/server/chats/route-auth";
import { updateFilesBodySchema } from "@/server/chats/schemas";
import { listFiles, replaceFiles } from "@/server/db/queries/hpt-store";
import { requestBuild } from "@/server/hpt/build-queue";
import { acquireGeneration } from "@/server/hpt/generation-registry";
import {
  type ProjectFile,
  partitionProjectFiles,
} from "@/server/hpt/project-files";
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
 * deletes a file), checks every written file with the sandbox's project rules
 * (`project-files.ts`) and only then stores the project. A written file that
 * breaks them stores nothing (400). Stored files that already break them
 * (saved before the rules applied) do not block a save and can be deleted;
 * the build leaves them out. Holds the chat's generation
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
  const stored = new Map<string, string>();
  for (const file of (await listFiles(chatId)).files) {
    stored.set(file.path, file.content);
  }
  // Order for the rules: rewritten stored files first, then untouched stored
  // files, then new files. A pre-existing violation (e.g. a case clash saved
  // before the rules applied) is then blamed on the untouched file, never on
  // the one being saved, and a new file is the one over the limit.
  const rewritten = new Map<string, string>();
  const added = new Map<string, string>();
  for (const [path, content] of edits) {
    const existed = stored.delete(path);
    if (content !== null) {
      (existed ? rewritten : added).set(path, content);
    }
  }
  const project: ProjectFile[] = [...rewritten, ...stored, ...added].map(
    ([path, content]) => ({ path, content }),
  );
  const rejected = partitionProjectFiles(project).skipped.find(
    (file) => edits.get(file.path) != null,
  );
  if (rejected) {
    throw badRequestError(rejected.error);
  }

  await replaceFiles(chatId, project);
}
