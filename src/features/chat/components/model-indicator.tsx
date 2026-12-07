"use client";

import { AiChipIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useSession } from "next-auth/react";
import useSWR from "swr";

const MODEL_URL = "/api/model";

/** Read-only: the local model is configured on the server (MODEL_NAME). */
export function ModelIndicator() {
  const { status } = useSession();
  const { data } = useSWR<{ model: string }>(
    status === "authenticated" ? MODEL_URL : null,
  );

  if (!data?.model) {
    return null;
  }

  return (
    <span
      className="inline-flex h-8 min-w-0 items-center gap-1.5 px-2 text-muted-foreground text-xs"
      title="The local model HPT uses. Set MODEL_NAME on the server to change it."
    >
      <HugeiconsIcon icon={AiChipIcon} strokeWidth={2} className="size-3.5" />
      <span className="sr-only">Model:</span>
      <span className="truncate font-mono">{data.model}</span>
    </span>
  );
}
