"use client";

import useSWR from "swr";
import { CONNECTIONS_CACHE_KEY } from "../lib/plugins-api";
import type { PublicConnection } from "../lib/types";

/** The signed-in user's connections (never a secret), through SWR. */
export function useConnections() {
  const { data, error, isLoading, isValidating, mutate } = useSWR<{
    connections: PublicConnection[];
  }>(CONNECTIONS_CACHE_KEY);

  return {
    connections: data?.connections ?? [],
    /** False until the first successful load: rows may already be connected. */
    loaded: data !== undefined,
    error: error instanceof Error ? error : undefined,
    isLoading,
    isValidating,
    mutate,
  };
}
