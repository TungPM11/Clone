"use client";

import type { Chat, Message } from "@v0-sdk/react";
import { useRef, useState } from "react";
import { ResizableLayout } from "@/components/layout/resizable-layout";
import { PendingEdits } from "@/features/visual-edit/components/pending-edits";
import { useVisualEdit } from "@/features/visual-edit/hooks/use-visual-edit";
import { composeMessage } from "@/features/visual-edit/lib/compose-message";
import { cn } from "@/lib/utils";
import { type SentPrompt, useChatSession } from "../hooks/use-chat-session";
import { usePromptComposer } from "../hooks/use-prompt-composer";
import { ChatConversation } from "./chat-conversation";
import { CodePanel } from "./code-panel";
import { PreviewPanel, type PreviewTarget } from "./preview-panel";
import { PromptComposer } from "./prompt-composer";

type WorkspaceView = "preview" | "code";
type MobilePanel = "chat" | WorkspaceView;

const MOBILE_PANELS: { value: MobilePanel; label: string }[] = [
  { value: "chat", label: "Chat" },
  { value: "preview", label: "Preview" },
  { value: "code", label: "Code" },
];

const VIEWS: { value: WorkspaceView; label: string }[] = [
  { value: "preview", label: "Preview" },
  { value: "code", label: "Code" },
];

interface ChatWorkspaceProps {
  chat: Chat;
  initialMessages: Message[];
  initialCursor: string | null;
  previewTarget: PreviewTarget | null;
}

function SegmentedControl<Value extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: Value;
  options: { value: Value; label: string }[];
  onChange: (value: Value) => void;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn("flex gap-0.5 rounded-lg bg-muted p-0.5", className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-6 flex-1 rounded-md px-2.5 font-medium text-muted-foreground text-xs outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30",
            value === option.value &&
              "bg-background text-foreground shadow-xs ring-1 ring-foreground/10",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function ChatWorkspace({
  chat,
  initialMessages,
  initialCursor,
  previewTarget,
}: ChatWorkspaceProps) {
  const [view, setView] = useState<WorkspaceView>("preview");
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>("chat");
  const [revision, setRevision] = useState(0);
  const composer = usePromptComposer(chat.id);

  const session = useChatSession({
    chatId: chat.id,
    chatCreatedAt: chat.createdAt,
    initialMessages,
    initialCursor,
    onContentChange: () => setRevision((current) => current + 1),
    onPromptRejected: (prompt) =>
      composer.restore(prompt.text, prompt.attachments),
  });

  const activeView: WorkspaceView = mobilePanel === "chat" ? view : mobilePanel;
  const [hasOpenedCode, setHasOpenedCode] = useState(false);
  if (activeView === "code" && !hasOpenedCode) {
    setHasOpenedCode(true);
  }
  const bumpRevision = () => setRevision((current) => current + 1);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const edit = useVisualEdit({
    chatId: chat.id,
    revision,
    iframeRef,
    onSaved: bumpRevision,
  });

  const hasWaiting =
    edit.notes.length + edit.done.length + edit.changes.length > 0;

  /** The waiting design edits go out with what was typed. */
  const sendPrompt = async (prompt: SentPrompt) => {
    if (session.isBusy) {
      return false;
    }
    const { notes, done, saved } = edit.takeForSend();
    await saved;
    return session.send({
      ...prompt,
      text: composeMessage(prompt.text, notes, done),
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 border-b p-2 md:hidden">
        <SegmentedControl
          label="Workspace view"
          value={mobilePanel}
          options={MOBILE_PANELS}
          onChange={setMobilePanel}
          className="w-full"
        />
      </div>

      <ResizableLayout
        className="min-h-0 flex-1"
        defaultLeftWidth={36}
        minLeftWidth={26}
        leftClassName={cn(mobilePanel !== "chat" && "max-md:hidden")}
        rightClassName={cn(mobilePanel === "chat" && "max-md:hidden")}
        leftPanel={
          <>
            <ChatConversation session={session} />
            <div className="shrink-0 px-3 pt-1 pb-3">
              <PendingEdits edit={edit} />
              <PromptComposer
                composer={composer}
                onSubmit={sendPrompt}
                canSendEmpty={hasWaiting}
                isBusy={session.isBusy}
                onStop={() => session.stop()}
                isStopping={session.isStopping}
                placeholder="Ask HPT for changes…"
                className="mx-auto w-full max-w-3xl"
              />
            </div>
          </>
        }
        rightPanel={
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex h-11 shrink-0 items-center gap-2 border-b px-2">
              <SegmentedControl
                label="Workspace view"
                value={view}
                options={VIEWS}
                onChange={setView}
                className="max-md:hidden"
              />
            </div>
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col",
                activeView !== "preview" && "hidden",
              )}
            >
              <PreviewPanel
                chatId={chat.id}
                target={previewTarget}
                revision={revision}
                isGenerating={session.isBusy}
                iframeRef={iframeRef}
                edit={edit}
              />
            </div>
            {hasOpenedCode && (
              <div
                className={cn(
                  "flex min-h-0 flex-1 flex-col",
                  activeView !== "code" && "hidden",
                )}
              >
                <CodePanel
                  chatId={chat.id}
                  revision={revision}
                  isBusy={session.isBusy || edit.hasChanges}
                  onSaved={bumpRevision}
                />
              </div>
            )}
          </div>
        }
      />
    </div>
  );
}
