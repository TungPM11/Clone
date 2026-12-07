"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  Folder01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { HoverCard } from "radix-ui";
import { useState } from "react";
import { getChatDisplayName } from "@/features/chats/lib/chat-display";
import type { ChatSummary } from "@/features/chats/types";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { cn } from "@/lib/utils";
import { newChatPath, projectPath } from "../lib/api";
import type { ProjectGroup } from "../lib/group";
import { useChatMenu, useProjectMenu } from "./item-menus";
import { ContextArea } from "./menu";
import { PreviewThumbnail, usePreviewInfo } from "./preview-thumbnail";

const ROW =
  "flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent";

export function ChatRow({
  chat,
  pathname,
}: {
  chat: ChatSummary;
  pathname: string;
}) {
  const menu = useChatMenu(chat);
  const href = `/chats/${chat.id}`;
  return (
    <ContextArea entries={menu.entries}>
      <Link
        href={href}
        aria-current={pathname === href ? "page" : undefined}
        className={cn(ROW, "pl-6", pathname === href && "bg-accent")}
      >
        <span className="size-1.5 shrink-0 rounded-full border border-muted-foreground" />
        <span className="min-w-0">
          <span className="block truncate">{getChatDisplayName(chat)}</span>
          <span className="block text-muted-foreground text-xs">
            {formatRelativeTime(chat.updatedAt ?? chat.createdAt)}
          </span>
        </span>
      </Link>
      {menu.dialogs}
    </ContextArea>
  );
}

/** Rendered only while the pointer is on the project, so it loads then. */
function Peek({ group }: { group: ProjectGroup }) {
  const info = usePreviewInfo(group.chats[0]?.id);
  const count = group.chats.length;
  return (
    <>
      <PreviewThumbnail info={info} />
      <div className="space-y-1 border-t p-3 text-xs">
        <div className="flex justify-between gap-2">
          <span className="truncate font-medium text-sm">
            {group.project.name}
          </span>
          <span className="shrink-0 text-muted-foreground">
            {formatRelativeTime(new Date(group.activity))}
          </span>
        </div>
        <p className="text-muted-foreground">Chưa publish</p>
        <p className="text-muted-foreground">
          {count} {count === 1 ? "chat" : "chats"}
        </p>
      </div>
    </>
  );
}

export function ProjectRow({
  group,
  pathname,
}: {
  group: ProjectGroup;
  pathname: string;
}) {
  const [isOpen, setIsOpen] = useState(true);
  const { project, chats } = group;
  const menu = useProjectMenu(project);
  const href = projectPath(project.id);

  return (
    <li>
      <ContextArea entries={menu.entries}>
        <HoverCard.Root openDelay={300} closeDelay={100}>
          <HoverCard.Trigger asChild>
            <div
              className={cn(
                "group/project flex items-center rounded-md hover:bg-accent",
                pathname === href && "bg-accent",
              )}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Collapse" : "Expand"} ${project.name}`}
                onClick={() => setIsOpen((open) => !open)}
                className="flex size-7 shrink-0 items-center justify-center"
              >
                <HugeiconsIcon
                  icon={Folder01Icon}
                  strokeWidth={2}
                  className="size-3.5 group-focus-within/project:hidden group-hover/project:hidden"
                />
                <HugeiconsIcon
                  icon={ArrowDown01Icon}
                  strokeWidth={2}
                  className={cn(
                    "hidden size-3.5 group-focus-within/project:block group-hover/project:block",
                    !isOpen && "-rotate-90",
                  )}
                />
              </button>
              <Link
                href={href}
                className="min-w-0 flex-1 truncate py-1.5 text-sm"
              >
                {project.name}
              </Link>
              <Link
                href={newChatPath(project.id)}
                aria-label={`New chat in ${project.name}`}
                title="New chat in this project"
                className="flex size-7 shrink-0 items-center justify-center opacity-0 focus-visible:opacity-100 group-hover/project:opacity-100 max-md:opacity-100"
              >
                <HugeiconsIcon
                  icon={Add01Icon}
                  strokeWidth={2}
                  className="size-3.5"
                />
              </Link>
            </div>
          </HoverCard.Trigger>
          <HoverCard.Portal>
            <HoverCard.Content
              side="right"
              align="start"
              sideOffset={8}
              className="z-50 w-80 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg max-md:hidden"
            >
              <Peek group={group} />
            </HoverCard.Content>
          </HoverCard.Portal>
        </HoverCard.Root>
      </ContextArea>
      {menu.dialogs}
      {isOpen &&
        chats.map((chat) => (
          <ChatRow key={chat.id} chat={chat} pathname={pathname} />
        ))}
    </li>
  );
}
