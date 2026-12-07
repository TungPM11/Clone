"use client";

import { Add01Icon, GitForkIcon, StarIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { LoadErrorState } from "@/components/load-states";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { getChatDisplayName } from "@/features/chats/lib/chat-display";
import type { ChatSummary } from "@/features/chats/types";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { useProjects } from "../hooks/use-projects";
import { newChatPath } from "../lib/api";
import type { ProjectGroup } from "../lib/group";
import { useChatMenu, useProjectMenu } from "./item-menus";
import { ButtonMenu, NOT_YET, notYet } from "./menu";
import { PreviewThumbnail, usePreviewInfo } from "./preview-thumbnail";

const MAX_RECENT_CHATS = 5;
const STATUS = {
  ready: ["Ready", "bg-green-500"],
  building: ["Building", "bg-amber-500"],
  failed: ["Failed", "bg-destructive"],
  idle: ["Preview", "bg-muted-foreground"],
} as const;

function RecentChat({ chat }: { chat: ChatSummary }) {
  const menu = useChatMenu(chat);
  return (
    <li className="flex items-center gap-2 py-2">
      <Link
        href={`/chats/${chat.id}`}
        className="min-w-0 flex-1 truncate text-sm"
      >
        {getChatDisplayName(chat)}
      </Link>
      <span className="shrink-0 text-muted-foreground text-xs">
        {formatRelativeTime(chat.updatedAt ?? chat.createdAt)}
      </span>
      <ButtonMenu label="Open chat actions" entries={menu.entries} />
      {menu.dialogs}
    </li>
  );
}

/** What v0 calls the production deployment; HPT has no publishing yet. */
function Deployment({ group }: { group: ProjectGroup }) {
  const { data: session } = useSession();
  const info = usePreviewInfo(group.chats[0]?.id);
  const [label, dot] = info ? STATUS[info.status] : STATUS.idle;
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <h2 className="border-b px-4 py-3 font-semibold text-sm">
        Production Deployment
      </h2>
      <div className="p-4">
        <PreviewThumbnail info={info} className="rounded-lg border" />
        <dl className="mt-3 divide-y text-sm">
          <div className="flex items-center gap-2 py-2">
            <span className={`size-2 rounded-full ${dot}`} />
            {group.chats.length > 0 ? label : "No chats yet"}
          </div>
          <div className="py-2 text-muted-foreground">Chưa publish</div>
          <div className="truncate py-2 text-muted-foreground">
            {session?.user?.email} ·{" "}
            {formatRelativeTime(new Date(group.activity))}
          </div>
        </dl>
      </div>
    </section>
  );
}

function Content({ group }: { group: ProjectGroup }) {
  const { project, chats } = group;
  const menu = useProjectMenu(project);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="flex min-w-0 flex-1 items-center gap-2 font-semibold text-2xl">
          <Link href="/projects" className="text-muted-foreground">
            Projects
          </Link>
          <span aria-hidden="true">›</span>
          <span className="truncate">{project.name}</span>
        </h1>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Add to favorites"
          title={NOT_YET}
          onClick={notYet}
        >
          <HugeiconsIcon icon={StarIcon} strokeWidth={2} />
        </Button>
        <ButtonMenu label="Project actions" entries={menu.pageEntries} />
        <Button variant="outline" title={NOT_YET} onClick={notYet}>
          <HugeiconsIcon
            icon={GitForkIcon}
            strokeWidth={2}
            data-icon="inline-start"
          />
          Clone
        </Button>
        <Button asChild>
          <Link href={newChatPath(project.id)}>
            <HugeiconsIcon
              icon={Add01Icon}
              strokeWidth={2}
              data-icon="inline-start"
            />
            New Chat
          </Link>
        </Button>
      </div>

      <Deployment group={group} />

      <section>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-sm">Recent Chats</h2>
          <Link
            href={`/chats?project=${project.id}`}
            className="text-muted-foreground text-xs"
          >
            View All ›
          </Link>
        </div>
        {chats.length === 0 ? (
          <p className="py-4 text-muted-foreground text-sm">No chats yet</p>
        ) : (
          <ul className="divide-y">
            {chats.slice(0, MAX_RECENT_CHATS).map((chat) => (
              <RecentChat key={chat.id} chat={chat} />
            ))}
          </ul>
        )}
      </section>
      {menu.dialogs}
    </div>
  );
}

export function ProjectDetail({ projectId }: { projectId: string }) {
  const { groups, isLoading, error } = useProjects();
  const group = groups.find((item) => item.project.id === projectId);

  if (group) {
    return <Content group={group} />;
  }
  if (error) {
    return <LoadErrorState title="Couldn't load this project" />;
  }
  return isLoading ? (
    <Spinner className="mx-auto size-5" />
  ) : (
    <p className="text-center text-muted-foreground text-sm">
      Project not found
    </p>
  );
}
