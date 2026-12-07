"use client";

import { SidebarLeftIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { GitHubIcon } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ChatSelector } from "@/features/chats/components/chat-selector/chat-selector";
import { useSearchParamFlag } from "@/hooks/use-search-param-flag";
import { REPOSITORY_URL } from "@/lib/links";
import { useSidebarToggle } from "./app-shell";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-toggle";

const AvatarSkeleton = () => <Skeleton className="size-8 rounded-full" />;

const UserNav = dynamic(() => import("./user-nav").then((mod) => mod.UserNav), {
  ssr: false,
  loading: AvatarSkeleton,
});

function SessionRefreshListener() {
  const { update } = useSession();
  useSearchParamFlag("refresh", "session", () => {
    update();
  });
  return null;
}

function SignedOutActions() {
  return (
    <div className="flex items-center gap-1">
      <Button asChild variant="ghost">
        <Link href="/login">Sign in</Link>
      </Button>
      <Button asChild>
        <Link href="/register">Sign up</Link>
      </Button>
    </div>
  );
}

export function AppHeader() {
  const { data: session, status } = useSession();
  const toggleSidebar = useSidebarToggle();

  return (
    <header className="sticky top-0 z-40 shrink-0 border-b bg-background">
      <Suspense fallback={null}>
        <SessionRefreshListener />
      </Suspense>

      <div className="flex h-12 items-center justify-between gap-2 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-1">
          {status === "authenticated" && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Toggle sidebar"
              onClick={toggleSidebar}
            >
              <HugeiconsIcon icon={SidebarLeftIcon} strokeWidth={2} />
            </Button>
          )}
          <Link
            href="/"
            className="shrink-0 rounded-md p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            aria-label="HPT home"
          >
            <Logo className="[&>img]:h-8" />
          </Link>
          {status === "authenticated" && <ChatSelector />}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon"
                className="max-sm:hidden"
              >
                <Link
                  href={REPOSITORY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="View source on GitHub"
                >
                  <GitHubIcon size={14} />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>View source on GitHub</TooltipContent>
          </Tooltip>
          <ThemeToggle />
          {status === "loading" && <AvatarSkeleton />}
          {status === "authenticated" && <UserNav session={session} />}
          {status === "unauthenticated" && <SignedOutActions />}
        </div>
      </div>
    </header>
  );
}
