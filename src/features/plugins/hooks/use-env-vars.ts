"use client";

import useSWR from "swr";
import { ENV_VARS_CACHE_KEY } from "../lib/plugins-api";
import type { PublicEnvVar } from "../lib/types";

/** The signed-in user's environment variables: names only, values never. */
export function useEnvVars() {
  const { data, error, isLoading, isValidating, mutate } = useSWR<{
    variables: PublicEnvVar[];
  }>(ENV_VARS_CACHE_KEY);

  return {
    variables: data?.variables ?? [],
    loaded: data !== undefined,
    error: error instanceof Error ? error : undefined,
    isLoading,
    isValidating,
    mutate,
  };
}
