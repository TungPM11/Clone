"use client";

import { useChat } from "@ai-sdk/react";
import {
  type Message,
  prependV0UIMessageHistory,
  shouldResumeV0Chat,
  toV0UIMessages,
  V0Transport,
  type V0UIMessage,
} from "@v0-sdk/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import {
  chatUrls,
  fetchMessagesPage,
  stopMessage,
  USER_CHATS_CACHE_KEY,
} from "../lib/chat-api";
import { describeChatError } from "../lib/chat-errors";
import { type ImageAttachment, toFileParts } from "../lib/image-attachments";
import { mayBeGenerating } from "../lib/resume-policy";
import {
  consumeV0Response,
  findActiveAssistant,
  upsertMessage,
} from "../lib/v0-messages";

export interface SentPrompt {
  text: string;
  attachments: ImageAttachment[];
}

export interface ChatSessionError {
  message: string;
  canResume: boolean;
}

interface UseChatSessionOptions {
  chatId: string;
  /** When the chat was created: a brand-new chat is resumed even if empty. */
  chatCreatedAt: Date | string;
  initialMessages: Message[];
  initialCursor: string | null;
  onContentChange: () => void;
  onPromptRejected: (prompt: SentPrompt) => void;
}

const SYNC_LIMIT = 100;

type ExternalStream = "resume";

function createdTime(message: V0UIMessage): number {
  const createdAt = message.metadata?.createdAt;
  return createdAt ? new Date(createdAt).getTime() : Number.NaN;
}

export function useChatSession({
  chatId,
  chatCreatedAt,
  initialMessages,
  initialCursor,
  onContentChange,
  onPromptRejected,
}: UseChatSessionOptions) {
  const { mutate } = useSWRConfig();

  const transport = useMemo(
    () =>
      new V0Transport({
        chatId,
        urls: {
          create: chatUrls.create,
          send: chatUrls.messages,
          resume: chatUrls.resume,
        },
      }),
    [chatId],
  );
  const initialUiMessages = useMemo(
    () => toV0UIMessages(initialMessages),
    [initialMessages],
  );

  const [cursor, setCursor] = useState(initialCursor);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [externalStream, setExternalStream] = useState<ExternalStream | null>(
    null,
  );
  const [externalMessageId, setExternalMessageId] = useState<string | null>(
    null,
  );
  const [isStopping, setIsStopping] = useState(false);
  const [error, setError] = useState<ChatSessionError | null>(null);

  const inFlightRef = useRef(false);
  const pendingPromptRef = useRef<SentPrompt | null>(null);
  const externalAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(false);

  const chat = useChat<V0UIMessage>({
    id: chatId,
    messages: initialUiMessages,
    transport,
    throttle: 50,
    onFinish: ({ isAbort, isDisconnect, isError }) => {
      if (isAbort || (isError && !isDisconnect)) {
        return;
      }
      syncFromServer().then(resumeIfGenerating);
    },
    onError: (streamError) => {
      const info = describeChatError(streamError);

      if (info.wasRejected) {
        chat.setMessages((current) =>
          current.at(-1)?.role === "user" ? current.slice(0, -1) : current,
        );
        if (pendingPromptRef.current) {
          onPromptRejected(pendingPromptRef.current);
        }
      }
      setError({ message: info.message, canResume: !info.wasRejected });
    },
  });

  const isSending = chat.status === "submitted" || chat.status === "streaming";
  const isBusy = isSending || externalStream !== null;
  const activeAssistant = externalMessageId
    ? chat.messages.find((message) => message.id === externalMessageId)
    : isBusy
      ? findActiveAssistant(chat.messages)
      : undefined;

  async function syncFromServer(): Promise<Message[] | null> {
    try {
      const page = await fetchMessagesPage(chatId, { limit: SYNC_LIMIT });
      const fresh = toV0UIMessages(page.messages);
      const oldestFresh = fresh[0]
        ? createdTime(fresh[0])
        : Number.POSITIVE_INFINITY;

      chat.setMessages((current) => [
        ...current.filter((message) => createdTime(message) < oldestFresh),
        ...fresh,
      ]);
      onContentChange();
      mutate(USER_CHATS_CACHE_KEY);
      return page.messages;
    } catch (syncError) {
      console.error("Failed to refresh messages:", syncError);
      return null;
    }
  }

  async function runExternalStream(
    kind: ExternalStream,
    request: (signal: AbortSignal) => Promise<Response>,
  ): Promise<void> {
    if (externalAbortRef.current) {
      return;
    }
    const controller = new AbortController();
    externalAbortRef.current = controller;
    setExternalStream(kind);
    setError(null);
    let receivedUpdate = false;

    const failure = await request(controller.signal)
      .then((response) =>
        consumeV0Response(response, {
          chatId,
          signal: controller.signal,
          onMessage: (message) => {
            receivedUpdate = true;
            setExternalMessageId(message.id);
            chat.setMessages((current) => upsertMessage(current, message));
          },
        }),
      )
      .then(
        () => null,
        (streamError: unknown) => streamError ?? new Error("Request failed"),
      );

    if (failure && !controller.signal.aborted) {
      const info = describeChatError(failure);
      setError({
        message: info.message,
        canResume: !info.wasRejected,
      });
    }

    externalAbortRef.current = null;
    setExternalStream(null);
    setExternalMessageId(null);
    const fresh = await syncFromServer();

    if (!(failure || controller.signal.aborted) && receivedUpdate) {
      await resumeIfGenerating(fresh);
    }
  }

  const resume = () =>
    runExternalStream("resume", (signal) =>
      fetch(chatUrls.resume(chatId), { method: "POST", signal }),
    );

  async function resumeIfGenerating(fresh: Message[] | null): Promise<void> {
    if (isMountedRef.current && fresh && shouldResumeV0Chat(fresh)) {
      await resume();
    }
  }

  const didAutoResumeRef = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per mounted chat; the page remounts this per chat ID
  useEffect(() => {
    if (didAutoResumeRef.current) {
      return;
    }
    didAutoResumeRef.current = true;
    if (mayBeGenerating(initialMessages, { chatCreatedAt })) {
      resume();
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      setTimeout(() => {
        if (!isMountedRef.current) {
          externalAbortRef.current?.abort();
        }
      }, 0);
    };
  }, []);

  async function send(prompt: SentPrompt): Promise<boolean> {
    if (inFlightRef.current || isBusy || !prompt.text.trim()) {
      return false;
    }
    inFlightRef.current = true;

    const sendPrompt = async () => {
      setError(null);
      chat.clearError();
      pendingPromptRef.current = prompt;

      await chat.sendMessage({
        text: prompt.text,
        ...(prompt.attachments.length > 0 && {
          files: toFileParts(prompt.attachments),
        }),
      });
      return true;
    };

    const sent = await sendPrompt().catch(() => false);
    inFlightRef.current = false;
    return sent;
  }

  async function stop(): Promise<void> {
    if (isStopping) {
      return;
    }
    setIsStopping(true);
    try {
      if (activeAssistant) {
        await stopMessage(chatId, activeAssistant.id);
      }
    } catch (stopError) {
      toast.error(describeChatError(stopError).message);
    }

    externalAbortRef.current?.abort();
    await chat.stop();
    const fresh = await syncFromServer();

    const newest = fresh?.[0];
    if (
      !activeAssistant &&
      newest?.role === "assistant" &&
      newest.finishReason === null
    ) {
      await stopMessage(chatId, newest.id).catch(() => undefined);
      await syncFromServer();
    }
    setIsStopping(false);
  }

  async function loadOlder(): Promise<void> {
    if (!cursor || isLoadingOlder) {
      return;
    }
    setIsLoadingOlder(true);
    try {
      const page = await fetchMessagesPage(chatId, { cursor });
      chat.setMessages((current) =>
        prependV0UIMessageHistory(current, page.messages),
      );
      setCursor(page.cursor);
    } catch (loadError) {
      toast.error(describeChatError(loadError).message);
    }
    setIsLoadingOlder(false);
  }

  return {
    messages: chat.messages,
    status: chat.status,
    isBusy,
    isStreaming: isBusy && activeAssistant !== undefined,
    activeAssistantId: activeAssistant?.id ?? null,
    externalStream,
    isStopping,
    error,
    dismissError: () => {
      setError(null);
      chat.clearError();
    },
    hasOlder: cursor !== null,
    isLoadingOlder,
    send,
    stop,
    resume,
    loadOlder,
  };
}

export type ChatSession = ReturnType<typeof useChatSession>;
