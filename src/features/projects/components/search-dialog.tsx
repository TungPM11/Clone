"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { getChatDisplayName } from "@/features/chats/lib/chat-display";
import { useProjects } from "../hooks/use-projects";
import { projectPath } from "../lib/api";
import { CommandDialog } from "./command-dialog";
import { ProjectDialog } from "./name-dialog";

export function SearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { projects, chats } = useProjects();
  const [isCreating, setIsCreating] = useState(false);

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Search"
        placeholder="Search chats and projects"
        commands={[
          {
            key: "new-chat",
            label: "New Chat",
            group: "Quick actions",
            always: true,
            run: () => router.push("/"),
          },
          {
            key: "new-project",
            label: "New Project",
            group: "Quick actions",
            always: true,
            run: () => setIsCreating(true),
          },
          ...projects.map((project) => ({
            key: project.id,
            label: project.name,
            group: "Projects",
            run: () => router.push(projectPath(project.id)),
          })),
          ...chats.map((chat) => ({
            key: chat.id,
            label: getChatDisplayName(chat),
            group: "Chats",
            run: () => router.push(`/chats/${chat.id}`),
          })),
        ]}
      />
      <ProjectDialog
        open={isCreating}
        onOpenChange={setIsCreating}
        onDone={(project) => router.push(projectPath(project.id))}
      />
    </>
  );
}
