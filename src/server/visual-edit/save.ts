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
 * Applies the changes made on a preview built from `hashes`. Returns the files
 * that changed since that build (nothing is written then), or [] once saved.
 */
export async function saveVisualEdits(
  chatId: string,
  changes: Change[],
  hashes: Record<string, string>,
): Promise<string[]> {
  assertValues(changes);
  const project = await loadProject(chatId);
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
  return [];
}
