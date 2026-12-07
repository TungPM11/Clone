"use client";

import { Delete02Icon } from "@hugeicons/core-free-icons";
import { useState } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { USER_CHATS_CACHE_KEY } from "@/features/chat/lib/chat-api";
import { RenameChatDialog } from "@/features/chats/components/chat-selector/rename-chat-dialog";
import { useChatActions } from "@/features/chats/hooks/use-chat-actions";
import type { ChatSummary } from "@/features/chats/types";
import { useProjects } from "../hooks/use-projects";
import { moveChat, projectPath } from "../lib/api";
import { type ProjectSummary, projectIdOf } from "../lib/group";
import type { MenuEntry } from "./menu";
import { ProjectDialog } from "./name-dialog";

const openTab = (path: string) => {
  window.open(path, "_blank", "noopener");
};

const copyLink = (path: string) => {
  navigator.clipboard
    .writeText(`${window.location.origin}${path}`)
    .then(() => toast.success("Link copied"))
    .catch(() => toast.error("Couldn't copy the link"));
};

/** What can be done with a chat, and the dialogs that go with it. */
export function useChatMenu(chat: ChatSummary) {
  const actions = useChatActions(chat);
  const { projects } = useProjects();
  const { mutate } = useSWRConfig();
  const { openDialog, setOpenDialog, pendingAction } = actions;
  const path = `/chats/${chat.id}`;
  const current = projectIdOf(chat);

  const move = (projectId: string | null) => {
    moveChat(chat.id, projectId)
      .then(() => mutate(USER_CHATS_CACHE_KEY))
      .catch((error: Error) => toast.error(error.message));
  };

  const moveTo: MenuEntry = {
    label: "Move to project",
    entries: [
      ...(current
        ? [{ label: "No project (Drafts)", onSelect: () => move(null) }]
        : []),
      ...projects
        .filter((project) => project.id !== current)
        .map((project) => ({
          label: project.name,
          onSelect: () => move(project.id),
        })),
    ],
  };
  const remove: MenuEntry = {
    label: "Delete",
    destructive: true,
    onSelect: () => setOpenDialog("delete"),
  };
  const shared: MenuEntry[] = [
    { label: "Rename", onSelect: actions.openRenameDialog },
    { label: "Add to Favorites" },
    { label: "Copy Link", onSelect: () => copyLink(path) },
    { label: "Invite" },
    { label: "Chat visibility" },
  ];

  const dialogProps = (dialog: typeof openDialog) => ({
    open: openDialog === dialog,
    onOpenChange: (open: boolean) => setOpenDialog(open ? dialog : null),
    isPending: pendingAction === dialog,
  });

  /** For rows in the sidebar and in lists. */
  const entries: MenuEntry[] = [
    { label: "Open in New Tab", onSelect: () => openTab(path) },
    "-",
    ...shared,
    moveTo,
    "-",
    remove,
    { label: "Archive" },
  ];
  /** For the chat's own header. */
  const headerEntries: MenuEntry[] = [
    ...shared,
    { label: "Duplicate" },
    { label: "Download ZIP" },
    "-",
    { label: "Settings" },
    { label: "Transfer" },
    moveTo,
    "-",
    remove,
    { label: "Archive" },
  ];

  return {
    entries,
    headerEntries,
    dialogs: (
      <>
        <RenameChatDialog
          {...dialogProps("rename")}
          name={actions.newName}
          onNameChange={actions.setNewName}
          onConfirm={actions.rename}
        />
        <ConfirmDialog
          {...dialogProps("delete")}
          icon={Delete02Icon}
          title="Delete this chat?"
          description="This permanently removes the chat, its messages and its preview. This can't be undone."
          confirmLabel="Delete chat"
          pendingLabel="Deleting..."
          destructive
          onConfirm={actions.remove}
        />
      </>
    ),
  };
}

export function useProjectMenu(project: ProjectSummary) {
  const [isRenaming, setIsRenaming] = useState(false);
  const path = projectPath(project.id);
  const rename: MenuEntry = {
    label: "Rename Project",
    onSelect: () => setIsRenaming(true),
  };
  const vercel: MenuEntry[] = [
    { label: "View on Vercel" },
    { label: "Env Variables" },
  ];

  /** Right click in the sidebar. */
  const entries: MenuEntry[] = [
    { label: "Open in New Tab", onSelect: () => openTab(path) },
    { label: "Copy Link", onSelect: () => copyLink(path) },
    "-",
    { label: "Project Settings" },
    rename,
    ...vercel,
  ];
  /** A row of the projects page. */
  const listEntries: MenuEntry[] = [
    rename,
    { label: "Project Settings" },
    ...vercel,
    {
      label: "View All Chats",
      onSelect: () => window.location.assign(`/chats?project=${project.id}`),
    },
  ];
  /** The project's own page. */
  const pageEntries: MenuEntry[] = [
    { label: "Project Settings" },
    rename,
    { label: "Visit Production" },
    ...vercel,
    "-",
    { label: "Transfer Project..." },
  ];

  return {
    entries,
    listEntries,
    pageEntries,
    dialogs: (
      <ProjectDialog
        project={project}
        open={isRenaming}
        onOpenChange={setIsRenaming}
      />
    ),
  };
}
