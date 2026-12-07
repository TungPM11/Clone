"use client";

import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { AppHeader } from "@/components/layout/app-header";
import { ProjectPicker } from "@/features/projects/components/project-picker";
import { useProjects } from "@/features/projects/hooks/use-projects";
import { useNewChat } from "../hooks/use-new-chat";
import { usePromptComposer } from "../hooks/use-prompt-composer";
import { NewChatHero } from "./new-chat-hero";

const NEW_CHAT_DRAFT_SCOPE = "new-chat";

export function NewChatView() {
  const requested = useSearchParams().get("project");
  const { status } = useSession();
  const { projects } = useProjects();
  // An unknown id in the address bar is ignored rather than sent along.
  const project = projects.find((item) => item.id === requested);
  const composer = usePromptComposer(NEW_CHAT_DRAFT_SCOPE);
  const newChat = useNewChat({
    projectId: project?.id,
    onPromptRejected: (prompt) =>
      composer.restore(prompt.text, prompt.attachments),
  });

  const pendingPrompt =
    newChat.messages
      .findLast((message) => message.role === "user")
      ?.parts.find((part) => part.type === "text")?.text ?? null;
  const isSignedIn = status === "authenticated";

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <AppHeader />
      <NewChatHero
        composer={composer}
        isCreating={newChat.isCreating}
        pendingPrompt={pendingPrompt}
        error={newChat.error}
        onDismissError={newChat.dismissError}
        onSubmit={(prompt) => newChat.create(prompt)}
        heading={
          project && (
            <h1 className="flex flex-wrap items-center justify-center gap-2 font-semibold text-3xl tracking-tight">
              <span className="text-muted-foreground">Let's build</span>
              <ProjectPicker project={project} variant="heading" />
            </h1>
          )
        }
        tools={isSignedIn && <ProjectPicker project={project} />}
      />
    </div>
  );
}
