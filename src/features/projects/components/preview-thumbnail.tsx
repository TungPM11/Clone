"use client";

import { useState } from "react";
import useSWR from "swr";
import { Spinner } from "@/components/ui/spinner";
import { chatUrls } from "@/features/chat/lib/chat-api";
import { cn } from "@/lib/utils";

const PAGE_WIDTH = 1280;
const PAGE_HEIGHT = 800;
const POLL_MS = 3000;

export interface PreviewInfo {
  preview: { url: string } | null;
  status: "idle" | "building" | "ready" | "failed";
}

export function usePreviewInfo(chatId: string | undefined) {
  const [isBuilding, setIsBuilding] = useState(false);
  return useSWR<PreviewInfo>(chatId ? chatUrls.previewUrl(chatId) : null, {
    // Every answer carries a new URL: refetching would reload the picture.
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    refreshInterval: isBuilding ? POLL_MS : 0,
    onSuccess: (info) => setIsBuilding(info.status === "building"),
  }).data;
}

/** The chat's built page, scaled down; to look at, not to use. */
export function PreviewThumbnail({
  info,
  className,
}: {
  info: PreviewInfo | undefined;
  className?: string;
}) {
  const [width, setWidth] = useState(0);
  const measure = (element: HTMLDivElement | null) => {
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry?.contentRect.width ?? 0),
    );
    observer.observe(element);
    return () => observer.disconnect();
  };
  const url = info?.status === "building" ? undefined : info?.preview?.url;

  return (
    <div
      ref={measure}
      className={cn(
        "relative aspect-[16/10] w-full overflow-hidden bg-muted",
        className,
      )}
    >
      {url && width > 0 ? (
        <iframe
          src={url}
          title="Preview thumbnail"
          aria-hidden="true"
          tabIndex={-1}
          loading="lazy"
          sandbox="allow-scripts allow-same-origin"
          className="pointer-events-none absolute top-0 left-0 origin-top-left bg-white"
          style={{
            width: PAGE_WIDTH,
            height: PAGE_HEIGHT,
            transform: `scale(${width / PAGE_WIDTH})`,
          }}
        />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground text-xs">
          {info?.status === "building" ? <Spinner /> : "Chưa có bản xem trước"}
        </div>
      )}
    </div>
  );
}
