import type { ChatSummary } from "@/features/chats/types";

export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: string | Date;
  updatedAt: string | Date;
}

export interface ProjectGroup {
  project: ProjectSummary;
  /** Newest first, as the chat list is. */
  chats: ChatSummary[];
  activity: number;
}

export function projectIdOf(chat: ChatSummary): string | null {
  const id = chat.metadata?.projectId;
  return typeof id === "string" ? id : null;
}

const time = (value: string | Date) => new Date(value).getTime();

/** Chats by project (most recently worked on first); the rest are drafts. */
export function groupChats(
  projects: ProjectSummary[],
  chats: ChatSummary[],
): { drafts: ChatSummary[]; groups: ProjectGroup[] } {
  const known = new Set(projects.map((project) => project.id));
  const groups = projects.map((project) => {
    const own = chats.filter((chat) => projectIdOf(chat) === project.id);
    const activity = Math.max(
      time(project.updatedAt),
      ...own.map((chat) => time(chat.updatedAt ?? chat.createdAt)),
    );
    return { project, chats: own, activity };
  });
  return {
    drafts: chats.filter((chat) => !known.has(projectIdOf(chat) ?? "")),
    groups: groups.sort((a, b) => b.activity - a.activity),
  };
}
