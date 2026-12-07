import "server-only";

import {
  validateThemeValue,
  validateValue,
} from "@/lib/visual-edit/properties";
import { type Change, parseLoc } from "@/lib/visual-edit/protocol";
import { listFiles, replaceFiles } from "@/server/db/queries/hpt-store";
import {
  type ProjectFile,
  partitionProjectFiles,
} from "@/server/hpt/project-files";
import { sourceHash } from "@/server/hpt/source-hash";
import { badRequestError } from "@/server/http/errors";
import { editProject, THEME_PATH, themeCss } from "./source-edit";

/**
 * The files as they were when editing of a build started, and as the last save
 * left them. Element locations refer to the former, so each save applies the
 * whole list of edits to it.
 */
interface Session {
  hashes: Record<string, string>;
  base: ProjectFile[];
  written: ProjectFile[];
}

// Per process, kept across dev-mode reloads. After a restart the preview is
// rebuilt from the stored files, so there is nothing to carry over.
const store = globalThis as typeof globalThis & {
  __hptEditSessions?: Map<string, Session>;
};
store.__hptEditSessions ??= new Map();
const sessions = store.__hptEditSessions;

export const endEditSession = (chatId: string) => sessions.delete(chatId);

const sameFiles = (a: ProjectFile[], b: ProjectFile[]) => {
  const contents = new Map(a.map((file) => [file.path, file.content]));
  return (
    a.length === b.length &&
    b.every((file) => contents.get(file.path) === file.content)
  );
};

const sameHashes = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys({ ...a, ...b }).every((path) => a[path] === b[path]);

/** The code element locations refer to: see `Session`. */
export async function loadEditable(chatId: string, hashes?: Session["hashes"]) {
  const stored = await loadProject(chatId);
  const session = sessions.get(chatId);
  // Only our own saves since the session began: use its starting point.
  const ours =
    session &&
    (!hashes || sameHashes(session.hashes, hashes)) &&
    sameFiles(session.written, stored);
  return ours ? session.base : stored;
}

export async function loadProject(chatId: string): Promise<ProjectFile[]> {
  const { files } = await listFiles(chatId);
  return files.map(({ path, content }) => ({ path, content }));
}

function assertValues(changes: Change[]) {
  for (const change of changes) {
    const invalid =
      (change.kind === "style" &&
        validateValue(change.property, change.value) === null) ||
      (change.kind === "theme" &&
        validateThemeValue(change.name, change.value) === null);
    if (invalid) {
      throw badRequestError("One of the values is not allowed");
    }
  }
}

/**
 * Makes the files what the build's code looks like with `changes`. Returns the
 * files that changed otherwise since that build (nothing is written then), or
 * [] once saved.
 */
export async function saveVisualEdits(
  chatId: string,
  changes: Change[],
  hashes: Record<string, string>,
): Promise<string[]> {
  assertValues(changes);
  const project = await loadEditable(chatId, hashes);
  const current = new Map(project.map((file) => [file.path, file.content]));
  const stale = (paths: Iterable<string>) =>
    [...new Set(paths)].filter((path) => {
      const content = current.get(path);
      return content === undefined || sourceHash(content) !== hashes[path];
    });

  const elements = changes.filter((change) => change.kind !== "theme");
  const outdated = stale(
    elements.map((change) => parseLoc(change.loc)?.path ?? ""),
  );
  if (outdated.length > 0) {
    return outdated;
  }
  const result = editProject(project, elements);
  if (!result.ok) {
    throw badRequestError(result.reason);
  }
  // Data text can live in another file than the element.
  const outdatedData = stale(result.files.keys());
  if (outdatedData.length > 0) {
    return outdatedData;
  }

  const theme = changes.filter((change) => change.kind === "theme");
  if (theme.length > 0) {
    result.files.set(
      THEME_PATH,
      themeCss(current.get(THEME_PATH) ?? "", theme),
    );
  }

  const next = new Map([...current, ...result.files]);
  const files = [...next].map(([path, content]) => ({ path, content }));
  const rejected = partitionProjectFiles(files).skipped.find((file) =>
    result.files.has(file.path),
  );
  if (rejected) {
    throw badRequestError(rejected.error);
  }
  await replaceFiles(chatId, files);
  // Read back: what the next save is compared with.
  sessions.set(chatId, {
    hashes,
    base: project,
    written: await loadProject(chatId),
  });
  return [];
}
