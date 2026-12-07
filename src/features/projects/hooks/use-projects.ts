"use client";

import useSWR from "swr";
import { useUserChats } from "@/features/chats/hooks/use-user-chats";
import { PROJECTS_CACHE_KEY } from "../lib/api";
import { groupChats, type ProjectSummary } from "../lib/group";

/** The user's projects with their chats, and the chats in none. */
export function useProjects() {
  const { chats, isSignedIn, isLoading: loadingChats } = useUserChats();
  const { data, error, isLoading } = useSWR<{ projects: ProjectSummary[] }>(
    isSignedIn ? PROJECTS_CACHE_KEY : null,
  );
  const projects = data?.projects ?? [];
  return {
    projects,
    chats,
    ...groupChats(projects, chats),
    error: error instanceof Error ? error : undefined,
    isLoading: isLoading || loadingChats,
  };
}
