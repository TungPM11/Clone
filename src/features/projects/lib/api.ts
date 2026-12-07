import { chatUrls } from "@/features/chat/lib/chat-api";
import { requestJson } from "@/lib/http-client";
import type { ProjectSummary } from "./group";

export const PROJECTS_CACHE_KEY = "/api/projects";

export const projectPath = (id: string) => `/projects/${id}`;
export const newChatPath = (id: string) => `/?project=${id}`;

export function createProject(name: string): Promise<ProjectSummary> {
  return requestJson<ProjectSummary>(
    PROJECTS_CACHE_KEY,
    { method: "POST", json: { name } },
    "Failed to create the project",
  );
}

export function renameProject(
  id: string,
  name: string,
): Promise<ProjectSummary> {
  return requestJson<ProjectSummary>(
    `${PROJECTS_CACHE_KEY}/${id}`,
    { method: "PATCH", json: { name } },
    "Failed to rename the project",
  );
}

export async function moveChat(
  chatId: string,
  projectId: string | null,
): Promise<void> {
  await requestJson(
    `${chatUrls.chat(chatId)}/project`,
    { method: "PUT", json: { projectId } },
    "Failed to move the chat",
  );
}
