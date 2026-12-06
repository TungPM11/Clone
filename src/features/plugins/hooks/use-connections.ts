"use client";

import useSWR from "swr";
import { CONNECTIONS_CACHE_KEY } from "../lib/plugins-api";
import type { PublicConnection } from "../lib/types";

/** The signed-in user's connections (never a secret), through SWR. */
export function useConnections() {
  const { data, error, isLoading, mutate } = useSWR<{
    connections: PublicConnection[];
  }>(CONNECTIONS_CACHE_KEY);

  return {
    connections: data?.connections ?? [],
    error: error instanceof Error ? error : undefined,
    isLoading,
    mutate,
  };
}
