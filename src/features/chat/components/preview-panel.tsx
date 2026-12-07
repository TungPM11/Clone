"use client";

import {
  ArrowUpRight01Icon,
  ComputerIcon,
  CursorRectangleSelection01Icon,
  Maximize01Icon,
  Minimize01Icon,
  RefreshIcon,
  SmartPhone01Icon,
  Tablet01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type RefObject, useRef, useState } from "react";
import useSWR from "swr";
import { WebPreviewNavigationButton } from "@/components/ai-elements/web-preview";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/features/visual-edit/components/confirm-dialog";
import { EditMockup } from "@/features/visual-edit/components/edit-intro";
import { EditPanel } from "@/features/visual-edit/components/edit-panel";
import { SelectionToolbar } from "@/features/visual-edit/components/selection-toolbar";
import type { VisualEdit } from "@/features/visual-edit/hooks/use-visual-edit";
import { useWindowEvent } from "@/hooks/use-window-event";
import { requestJson } from "@/lib/http-client";
import { cn } from "@/lib/utils";
import { chatUrls } from "../lib/chat-api";
import {
  failedRebuildLog,
  type PreviewBuildStatus,
} from "../lib/preview-status";

export interface PreviewTarget {
  url: string;
  origin: string;
}

type Device = "desktop" | "tablet" | "mobile";

const DEVICES: {
  value: Device;
  label: string;
  icon: IconSvgElement;
  width?: number;
}[] = [
  { value: "desktop", label: "Desktop", icon: ComputerIcon },
  { value: "tablet", label: "Tablet", icon: Tablet01Icon, width: 768 },
  { value: "mobile", label: "Phone", icon: SmartPhone01Icon, width: 390 },
];

const IFRAME_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-presentation";

const SETTLE_MS = 700;
/** How often to re-check the preview URL while a build is pending. */
const BUILD_POLL_MS = 1500;

interface PreviewUrlResponse extends PreviewBuildStatus {
  preview: PreviewTarget | null;
  building?: boolean;
}

interface PreviewPanelProps {
  chatId: string;
  target: PreviewTarget | null;
  revision: number;
  isGenerating: boolean;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  edit: VisualEdit;
  /** A request about one element, to be put in the chat box. */
  onComment: (message: string) => void;
}

function PreviewUnavailable() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={ComputerIcon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>Previews need a preview domain</EmptyTitle>
        <EmptyDescription>
          Generated apps run on a separate site for security. Set{" "}
          <code className="font-mono">PREVIEW_ORIGIN</code> to a domain that
          points at this deployment to enable previews.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

const buildVersion = (target: PreviewTarget | null) =>
  target ? new URL(target.url).searchParams.get("v") : null;

/**
 * The preview target, refetched whenever `revision` changes (an assistant
 * reply finished and the messages were re-synced, or a file was saved in the
 * code panel) and polled while the server reports a pending build.
 *
 * The URL carries `?v=<build version>`. Every fetch also mints a new token,
 * so the shown target only switches when the build version (or origin)
 * changes: a successful build reloads the iframe, a poll does not.
 * `reloadKey` also bumps when a build finishes (e.g. to show a new build
 * log under an unchanged version) and on manual refresh.
 */
function usePreviewTarget(
  chatId: string,
  initialTarget: PreviewTarget | null,
  revision: number,
  /** Unsaved edits: a new build must not reload the page under them. */
  frozen: boolean,
) {
  const [reloadKey, setReloadKey] = useState(0);
  // A number, not `(latest) => ...`: SWR evaluates a function interval only
  // when its polling effect runs (on a key or option change), i.e. before the
  // new key's first answer arrives, and the React Compiler keeps the
  // function's identity stable, so a function interval never started polling.
  const [isPolling, setIsPolling] = useState(false);
  const { data, mutate } = useSWR(
    [chatUrls.previewUrl(chatId), revision],
    ([url]) => requestJson<PreviewUrlResponse>(url),
    {
      keepPreviousData: true,
      revalidateOnFocus: false,
      refreshInterval: isPolling ? BUILD_POLL_MS : 0,
    },
  );
  const latest = data ? data.preview : initialTarget;
  const building = data?.building ?? false;
  if (building !== isPolling) {
    setIsPolling(building);
  }

  const [target, setTarget] = useState(initialTarget);
  if (
    !frozen &&
    (buildVersion(latest) !== buildVersion(target) ||
      latest?.origin !== target?.origin)
  ) {
    setTarget(latest);
  }

  const [wasBuilding, setWasBuilding] = useState(building);
  if (!frozen && building !== wasBuilding) {
    setWasBuilding(building);
    if (!building) {
      // Adopt the fresh URL too: after a failed rebuild the version is
      // unchanged, but the old token may have expired.
      setTarget(latest);
      setReloadKey((key) => key + 1);
    }
  }

  const refresh = async () => {
    try {
      const fresh = await mutate();
      if (fresh) {
        setTarget(fresh.preview);
      }
    } catch {
      // Keep the current URL; reloading it is still worth a try.
    }
    setReloadKey((key) => key + 1);
  };

  return {
    target,
    reloadKey,
    refresh,
    building,
    failedLog: failedRebuildLog(data),
  };
}

/** Shown when a rebuild failed and the preview still shows the old version. */
function FailedBuildBanner({ log }: { log: string }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div
      role="status"
      className="shrink-0 border-b bg-destructive/10 px-3 py-2 text-xs"
    >
      <div className="flex items-center gap-2">
        <span className="flex-1 text-destructive">
          Last build failed - showing the previous version.
        </span>
        {log && (
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            aria-expanded={isOpen}
            onClick={() => setIsOpen((value) => !value)}
          >
            {isOpen ? "Hide log" : "View log"}
          </button>
        )}
      </div>
      {isOpen && (
        <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-[11px]">
          {log}
        </pre>
      )}
    </div>
  );
}

export function PreviewPanel({
  chatId,
  target: initialTarget,
  revision,
  isGenerating,
  iframeRef,
  edit,
  onComment,
}: PreviewPanelProps) {
  const [isLeaving, setIsLeaving] = useState(false);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { target, reloadKey, refresh, building, failedLog } = usePreviewTarget(
    chatId,
    initialTarget,
    revision,
    edit.isDirty,
  );
  const cannotEdit = !target || isGenerating || building || failedLog !== null;
  const toggleEdit = () => {
    if (!edit.isOn) {
      edit.open();
    } else if (edit.isDirty) {
      setIsLeaving(true);
    } else {
      edit.close();
    }
  };
  const [isLoading, setIsLoading] = useState(true);
  const [device, setDevice] = useState<Device>("desktop");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const width = DEVICES.find((option) => option.value === device)?.width;

  const frameKey = `${target?.url ?? ""}#${reloadKey}`;
  const [loadedFrameKey, setLoadedFrameKey] = useState(frameKey);
  if (frameKey !== loadedFrameKey) {
    setLoadedFrameKey(frameKey);
    setIsLoading(true);
  }

  useWindowEvent("message", (event) => {
    if (
      event.origin !== target?.origin ||
      event.source !== iframeRef.current?.contentWindow ||
      (event.data as { type?: unknown } | null)?.type !== "hpt-preview-loading"
    ) {
      return;
    }
    clearTimeout(settleTimerRef.current);
    setIsLoading(true);
  });

  useWindowEvent(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        setIsFullscreen(false);
      }
    },
    { enabled: isFullscreen },
  );

  const handleLoad = () => {
    clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => setIsLoading(false), SETTLE_MS);
    edit.connect();
  };

  const reload = () => {
    setIsLoading(true);
    refresh();
  };

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col bg-background",
        isFullscreen && "fixed inset-0 z-50",
      )}
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b px-2">
        <div
          role="radiogroup"
          aria-label="Preview size"
          className="flex items-center gap-0.5"
        >
          {DEVICES.map((option) => (
            <WebPreviewNavigationButton
              key={option.value}
              tooltip={option.label}
              role="radio"
              aria-checked={device === option.value}
              variant={device === option.value ? "secondary" : "ghost"}
              onClick={() => setDevice(option.value)}
              disabled={!target}
            >
              <HugeiconsIcon icon={option.icon} strokeWidth={2} />
            </WebPreviewNavigationButton>
          ))}
        </div>
        <div className="flex-1" />
        <WebPreviewNavigationButton
          tooltip="Reload preview"
          onClick={reload}
          disabled={!target}
        >
          <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} />
        </WebPreviewNavigationButton>
        {target && (
          <WebPreviewNavigationButton tooltip="Open in new tab" asChild>
            <a
              href={target.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open preview in new tab"
            >
              <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} />
            </a>
          </WebPreviewNavigationButton>
        )}
        <WebPreviewNavigationButton
          tooltip={isFullscreen ? "Exit fullscreen (Esc)" : "Fullscreen"}
          onClick={() => setIsFullscreen((value) => !value)}
          disabled={!target}
        >
          <HugeiconsIcon
            icon={isFullscreen ? Minimize01Icon : Maximize01Icon}
            strokeWidth={2}
          />
        </WebPreviewNavigationButton>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="sm"
              variant={edit.isOn ? "default" : "ghost"}
              className="max-md:hidden"
              aria-pressed={edit.isOn}
              disabled={!edit.isOn && cannotEdit}
              onClick={toggleEdit}
            >
              <HugeiconsIcon icon={CursorRectangleSelection01Icon} />
              Edit
            </Button>
          </TooltipTrigger>
          {/* The last rule hides the arrow, drawn for the dark tooltip. */}
          <TooltipContent
            side="bottom"
            align="end"
            sideOffset={6}
            className="w-60 flex-col items-stretch gap-1 border bg-popover p-3 text-popover-foreground shadow-lg [&>span]:hidden"
          >
            <p className="font-medium text-sm">Annotate and Design</p>
            <p className="text-muted-foreground">
              Select and edit elements on the page
            </p>
            <EditMockup className="mt-2" />
          </TooltipContent>
        </Tooltip>
      </div>

      {target && failedLog !== null && <FailedBuildBanner log={failedLog} />}

      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-h-0 flex-1 justify-center overflow-auto bg-dot-grid bg-muted/30">
          {target ? (
            <>
              <div
                className={cn(
                  "h-full w-full bg-white transition-[max-width] duration-300",
                  width &&
                    "my-3 h-[calc(100%-1.5rem)] rounded-lg shadow-sm ring-1 ring-foreground/10",
                )}
                style={width ? { maxWidth: width } : undefined}
              >
                <iframe
                  key={reloadKey}
                  ref={iframeRef}
                  src={target.url}
                  title="App preview"
                  className={cn("size-full", width && "rounded-lg")}
                  sandbox={IFRAME_SANDBOX}
                  allow="clipboard-read; clipboard-write; fullscreen"
                  onLoad={handleLoad}
                />
              </div>
              {isLoading && (
                <div className="fade-in absolute inset-0 flex animate-in items-center justify-center bg-background/80 backdrop-blur-sm">
                  <div className="flex items-center gap-2 text-muted-foreground text-xs">
                    <Spinner className="size-3.5" />
                    {isGenerating
                      ? "Generating your app…"
                      : "Building preview…"}
                  </div>
                </div>
              )}
            </>
          ) : (
            <PreviewUnavailable />
          )}
          {edit.isOn && (
            <SelectionToolbar
              edit={edit}
              iframeRef={iframeRef}
              onComment={onComment}
            />
          )}
        </div>
        {edit.isOn && <EditPanel edit={edit} onReload={reload} />}
      </div>

      <ConfirmDialog
        open={isLeaving}
        onClose={() => setIsLeaving(false)}
        title="Discard unsaved edits?"
        description="Leaving edit mode throws away the changes you have not saved."
        cancel="Keep editing"
        confirm="Discard"
        onConfirm={edit.close}
      />
    </div>
  );
}
