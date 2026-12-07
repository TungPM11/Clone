import "server-only";

import { and, desc, eq, ne } from "drizzle-orm";
import { HttpError } from "@/server/http/errors";
import { getDb } from "../connection";
import { type HptProject, hpt_chats, hpt_files, hpt_projects } from "../schema";
import { listFiles, replaceFiles } from "./hpt-store";

export interface Project {
  id: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

const toProject = (row: HptProject): Project => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export async function listProjects(userId: string): Promise<Project[]> {
  const rows = await getDb()
    .select()
    .from(hpt_projects)
    .where(eq(hpt_projects.user_id, userId))
    .orderBy(desc(hpt_projects.updated_at));
  return rows.map(toProject);
}

export async function createProject(
  userId: string,
  name: string,
): Promise<Project> {
  const [row] = await getDb()
    .insert(hpt_projects)
    .values({ user_id: userId, name })
    .returning();
  if (!row) {
    throw new Error("Failed to create project");
  }
  return toProject(row);
}

/** 404 for someone else's project too: it must not reveal that it exists. */
export async function assertProjectOwner(
  projectId: string,
  userId: string,
): Promise<void> {
  const [row] = await getDb()
    .select({ id: hpt_projects.id })
    .from(hpt_projects)
    .where(
      and(eq(hpt_projects.id, projectId), eq(hpt_projects.user_id, userId)),
    );
  if (!row) {
    throw new HttpError(404, "Project not found");
  }
}

export async function renameProject(
  projectId: string,
  name: string,
): Promise<Project> {
  const [row] = await getDb()
    .update(hpt_projects)
    .set({ name, updated_at: new Date() })
    .where(eq(hpt_projects.id, projectId))
    .returning();
  if (!row) {
    throw new HttpError(404, "Project not found");
  }
  return toProject(row);
}

export async function setChatProject(
  chatId: string,
  projectId: string | null,
): Promise<void> {
  await getDb()
    .update(hpt_chats)
    .set({ project_id: projectId })
    .where(eq(hpt_chats.id, chatId));
}

/** Copies the most recently written code of the project into `chatId`. */
export async function copyLatestFiles(
  projectId: string,
  chatId: string,
): Promise<void> {
  const [latest] = await getDb()
    .select({ chatId: hpt_files.chat_id })
    .from(hpt_files)
    .innerJoin(hpt_chats, eq(hpt_files.chat_id, hpt_chats.id))
    .where(and(eq(hpt_chats.project_id, projectId), ne(hpt_chats.id, chatId)))
    .orderBy(desc(hpt_files.updated_at))
    .limit(1);
  if (latest) {
    const { files } = await listFiles(latest.chatId);
    await replaceFiles(
      chatId,
      files.map(({ path, content }) => ({ path, content })),
    );
  }
}
