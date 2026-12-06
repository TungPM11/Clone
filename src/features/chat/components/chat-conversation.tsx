"use client";

import {
  AlertCircleIcon,
  Copy01Icon,
  RefreshIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { V0UIMessage } from "@v0-sdk/react";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message } from "@/components/ai-elements/message";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import type { ChatSession } from "../hooks/use-chat-session";
import { isEmptyReply, replyMarker } from "../lib/reply-status";
import { getMessageText } from "../lib/v0-messages";
import { MessageParts } from "./message-parts";

interface ChatConversationProps {
  session: ChatSession;
}

function CopyButton({ text }: { text: string }) {
  const { copied, copy } = useCopyToClipboard();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => copy(text)}
          aria-label="Copy message"
        >
          <HugeiconsIcon
            icon={copied ? Tick02Icon : Copy01Icon}
            strokeWidth={2}
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copied" : "Copy"}</TooltipContent>
    </Tooltip>
  );
}

function MessageFooter({ message }: { message: V0UIMessage }) {
  const text = getMessageText(message);

  if (!text) {
    return null;
  }

  return (
    <div className="-ml-1.5 flex items-center gap-0.5 text-muted-foreground opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
      <CopyButton text={text} />
    </div>
  );
}

/** After a reload: says a reply was stopped or failed, and when it is empty. */
function ReplyNotice({ message }: { message: V0UIMessage }) {
  const marker = replyMarker(message);
  const empty = isEmptyReply(message);
  if (!(marker || empty)) {
    return null;
  }
  return (
    <p className="text-muted-foreground text-xs">
      {empty && <span className="italic">No reply text.</span>}
      {empty && marker && " "}
      {marker && (
        <span
          className={
            marker === "Failed" ? "font-medium text-destructive" : "font-medium"
          }
        >
          {marker}
        </span>
      )}
    </p>
  );
}

function StreamingIndicator({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 py-1 text-muted-foreground text-xs"
    >
      <Spinner className="size-3.5 shrink-0" />
      <span className="animate-pulse">{label}</span>
    </div>
  );
}

export function ChatConversation({ session }: ChatConversationProps) {
  const { messages } = session;
  const busyLabel =
    session.externalStream === "resume"
      ? "Reconnecting to the reply…"
      : "HPT is working…";

  return (
    <Conversation aria-busy={session.isBusy}>
      <ConversationContent>
        {session.hasOlder && (
          <div className="flex justify-center pb-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => session.loadOlder()}
              disabled={session.isLoadingOlder}
            >
              {session.isLoadingOlder && <Spinner data-icon="inline-start" />}
              Load earlier messages
            </Button>
          </div>
        )}

        {messages.map((message) => {
          const isStreaming = session.activeAssistantId === message.id;
          return (
            <Message
              from={message.role === "user" ? "user" : "assistant"}
              key={message.id}
            >
              <div className="flex min-w-0 flex-col gap-2">
                <span className="sr-only">
                  {message.role === "user" ? "You said:" : "HPT replied:"}
                </span>
                <MessageParts message={message} isStreaming={isStreaming} />
                {isStreaming && <StreamingIndicator label="Working…" />}
                {message.role === "assistant" && !isStreaming && (
                  <>
                    <ReplyNotice message={message} />
                    <MessageFooter message={message} />
                  </>
                )}
              </div>
            </Message>
          );
        })}

        {session.isBusy && !session.activeAssistantId && (
          <StreamingIndicator label={busyLabel} />
        )}

        {session.error && (
          <Alert variant="destructive" className="my-3">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
            <AlertDescription>{session.error.message}</AlertDescription>
            <AlertAction className="flex gap-1">
              {session.error.canResume && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => session.resume()}
                  disabled={session.isBusy}
                >
                  <HugeiconsIcon
                    icon={RefreshIcon}
                    strokeWidth={2}
                    data-icon="inline-start"
                  />
                  Reconnect
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={session.dismissError}>
                Dismiss
              </Button>
            </AlertAction>
          </Alert>
        )}
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
  );
}
