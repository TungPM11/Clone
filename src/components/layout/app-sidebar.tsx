"use client";

import {
  ArrowDown01Icon,
  BubbleChatIcon,
  FilterIcon,
  Folder01Icon,
  Layout01Icon,
  PaintBoardIcon,
  Plug01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { ButtonMenu, notYet } from "@/features/projects/components/menu";
import {
  ChatRow,
  ProjectRow,
} from "@/features/projects/components/project-tree";
import { SearchDialog } from "@/features/projects/components/search-dialog";
import { useProjects } from "@/features/projects/hooks/use-projects";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";
import { SidebarButton } from "./sidebar-button";

const MAX_DRAFTS = 8;
const MAX_RECENT_PROJECTS = 5;
const ITEM =
  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent";

function NavItem({
  icon,
  label,
  href,
  onClick,
}: {
  icon: IconSvgElement;
  label: string;
  href?: string;
  onClick?: () => void;
}) {
  const pathname = usePathname();
  const content = (
    <>
      <HugeiconsIcon icon={icon} strokeWidth={2} className="size-4" />
      {label}
    </>
  );
  if (href) {
    return (
      <Link
        href={href}
        aria-current={pathname === href ? "page" : undefined}
        className={cn(ITEM, pathname === href && "bg-accent")}
      >
        {content}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick ?? notYet} className={ITEM}>
      {content}
    </button>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <section>
      <div className="flex items-center justify-between px-2 pt-4 pb-1">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((open) => !open)}
          className="flex items-center gap-1 font-medium text-muted-foreground text-xs"
        >
          {title}
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            strokeWidth={2}
            className={cn("size-3", !isOpen && "-rotate-90")}
          />
        </button>
        {action}
      </div>
      {isOpen && children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-dashed p-3 text-center text-muted-foreground text-xs">
      {children}
    </p>
  );
}

export function AppSidebar({
  className,
  onNavigate,
}: {
  className?: string;
  onNavigate: () => void;
}) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { drafts, groups } = useProjects();
  const [isSearching, setIsSearching] = useState(false);
  const [recentOnly, setRecentOnly] = useState(false);
  const shown = recentOnly ? groups.slice(0, MAX_RECENT_PROJECTS) : groups;

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: only watches link clicks, which the keyboard also fires
    <aside
      aria-label="Sidebar"
      onClick={(event) => {
        if ((event.target as Element).closest("a")) {
          onNavigate();
        }
      }}
      className={cn(
        "sticky top-0 flex h-dvh w-64 shrink-0 flex-col border-r bg-background max-md:fixed max-md:left-0 max-md:z-50 max-md:shadow-xl",
        className,
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-between px-3">
        <Link href="/" aria-label="HPT home">
          <Logo className="[&>img]:h-8" />
        </Link>
        <SidebarButton action="Collapse" className="max-md:hidden" />
        <SidebarButton action="Close" className="md:hidden" />
      </div>

      <div className="flex gap-px p-2">
        <Button asChild className="flex-1 rounded-r-none">
          <Link href="/">New Chat</Link>
        </Button>
        <ButtonMenu
          label="New chat options"
          entries={[
            {
              label: "Blank Chat",
              onSelect: () => window.location.assign("/"),
            },
            { label: "Start from Git" },
            { label: "Start from Template" },
          ]}
        >
          <Button
            size="icon"
            className="rounded-l-none"
            aria-label="New chat options"
          >
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} />
          </Button>
        </ButtonMenu>
      </div>

      <nav aria-label="Main" className="px-2">
        <NavItem
          icon={Search01Icon}
          label="Search"
          onClick={() => setIsSearching(true)}
        />
        <NavItem icon={Folder01Icon} label="Projects" href="/projects" />
        <NavItem icon={BubbleChatIcon} label="Chats" href="/chats" />
        <NavItem icon={Plug01Icon} label="Plugins" href="/plugins" />
        <NavItem icon={PaintBoardIcon} label="Design Systems" />
        <NavItem icon={Layout01Icon} label="Templates" />
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <Section title="Drafts">
          {drafts.length === 0 ? (
            <Empty>No drafts yet</Empty>
          ) : (
            drafts
              .slice(0, MAX_DRAFTS)
              .map((chat) => (
                <ChatRow key={chat.id} chat={chat} pathname={pathname} />
              ))
          )}
          {drafts.length > MAX_DRAFTS && (
            <Link href="/chats" className={cn(ITEM, "text-muted-foreground")}>
              All chats
            </Link>
          )}
        </Section>

        <Section
          title="Projects"
          action={
            <ButtonMenu
              label="Filter projects"
              entries={[
                {
                  label: `Recent projects${recentOnly ? " ✓" : ""}`,
                  onSelect: () => setRecentOnly(true),
                },
                {
                  label: `All my projects${recentOnly ? "" : " ✓"}`,
                  onSelect: () => setRecentOnly(false),
                },
                { label: "All team projects" },
              ]}
            >
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Filter projects"
              >
                <HugeiconsIcon icon={FilterIcon} strokeWidth={2} />
              </Button>
            </ButtonMenu>
          }
        >
          {shown.length === 0 ? (
            <Empty>No projects yet</Empty>
          ) : (
            <ul>
              {shown.map((group) => (
                <ProjectRow
                  key={group.project.id}
                  group={group}
                  pathname={pathname}
                />
              ))}
            </ul>
          )}
        </Section>
      </div>

      <p className="truncate border-t px-4 py-3 text-muted-foreground text-xs">
        {session?.user?.email}
      </p>
      <SearchDialog open={isSearching} onOpenChange={setIsSearching} />
    </aside>
  );
}
