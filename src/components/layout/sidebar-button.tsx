"use client";

import { Cancel01Icon, SidebarLeftIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface SidebarState {
  /** Shows or hides the sidebar (a drawer on narrow screens). */
  toggle: () => void;
  /** Hidden by the user on a wide screen. */
  isCollapsed: boolean;
}

export const SidebarContext = createContext<SidebarState>({
  toggle: () => undefined,
  isCollapsed: false,
});

export const useSidebar = () => useContext(SidebarContext);

export function SidebarButton({
  action,
  className,
}: {
  action: "Collapse" | "Expand" | "Close";
  className?: string;
}) {
  const { toggle, isCollapsed } = useSidebar();
  const label = `${action} Sidebar`;

  return (
    // Remounted when the sidebar moves, or Ctrl B leaves the tooltip floating.
    <Tooltip key={String(isCollapsed)}>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          onClick={toggle}
          className={className}
        >
          <HugeiconsIcon
            icon={action === "Close" ? Cancel01Icon : SidebarLeftIcon}
            strokeWidth={2}
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">
        {label}
        <Kbd>Ctrl B</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}
