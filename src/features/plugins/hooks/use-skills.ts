"use client";

import useSWR from "swr";
import { SKILLS_CACHE_KEY } from "../lib/plugins-api";
import type { PublicSkill } from "../lib/types";

/** The signed-in user's skills (metadata only, never the content). */
export function useSkills() {
  const { data, error, isLoading, isValidating, mutate } = useSWR<{
    skills: PublicSkill[];
  }>(SKILLS_CACHE_KEY);

  return {
    skills: data?.skills ?? [],
    loaded: data !== undefined,
    error: error instanceof Error ? error : undefined,
    isLoading,
    isValidating,
    mutate,
  };
}
