"use client";

import { useSession } from "next-auth/react";
import {
  createContext,
  type ReactNode,
  Suspense,
  useContext,
  useState,
} from "react";
import { cn } from "@/lib/utils";
import { AppSidebar } from "./app-sidebar";

const SidebarToggle = createContext<() => void>(() => undefined);

/** Shows or hides the sidebar (a drawer on narrow screens). */
export const useSidebarToggle = () => useContext(SidebarToggle);

export function AppShell({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const toggle = () => {
    if (window.matchMedia("(min-width: 768px)").matches) {
      setIsCollapsed((collapsed) => !collapsed);
    } else {
      setIsDrawerOpen((open) => !open);
    }
  };

  return (
    <SidebarToggle.Provider value={toggle}>
      <div className="flex min-h-dvh">
        {status === "authenticated" && (
          // The sidebar reads the URL, which is only known at request time.
          <Suspense fallback={null}>
            <AppSidebar
              onNavigate={() => setIsDrawerOpen(false)}
              className={cn(
                !isDrawerOpen && "max-md:hidden",
                isCollapsed && "md:hidden",
              )}
            />
          </Suspense>
        )}
        {isDrawerOpen && (
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => setIsDrawerOpen(false)}
            className="fixed inset-0 z-40 bg-black/50 md:hidden"
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </SidebarToggle.Provider>
  );
}
