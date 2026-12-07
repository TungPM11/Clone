"use client";

import { useSession } from "next-auth/react";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { AppSidebar } from "./app-sidebar";
import { SidebarContext } from "./sidebar-button";

export function AppShell({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const toggle = () => {
    if (window.matchMedia("(min-width: 640px)").matches) {
      setIsCollapsed((collapsed) => !collapsed);
    } else {
      setIsDrawerOpen((open) => !open);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isShortcut =
        (event.ctrlKey || event.metaKey) &&
        !(event.shiftKey || event.altKey || event.repeat) &&
        event.key.toLowerCase() === "b";
      if (isShortcut) {
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <SidebarContext.Provider value={{ toggle, isCollapsed }}>
      <div className="flex min-h-dvh">
        {status === "authenticated" && (
          // The sidebar reads the URL, which is only known at request time.
          <Suspense fallback={null}>
            <AppSidebar
              onNavigate={() => setIsDrawerOpen(false)}
              className={cn(
                !isDrawerOpen && "max-sm:hidden",
                isCollapsed && "sm:hidden",
              )}
            />
          </Suspense>
        )}
        {isDrawerOpen && (
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => setIsDrawerOpen(false)}
            className="fixed inset-0 z-40 bg-black/50 sm:hidden"
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </SidebarContext.Provider>
  );
}
