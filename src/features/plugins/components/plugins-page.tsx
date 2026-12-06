"use client";

import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useConnections } from "../hooks/use-connections";
import {
  connectionStates,
  customMcpEntries,
  findConnection,
} from "../lib/connection-state";
import type { PagedSectionKind } from "../lib/pagination";
import type { CatalogEntry, CatalogPage } from "../lib/types";
import { CatalogSection } from "./catalog-section";
import {
  type ConnectableEntry,
  ConnectDialog,
  isConnectable,
} from "./connect-dialog";
import { CustomMcpDialog } from "./custom-mcp-dialog";
import { ManageDialog } from "./manage-dialog";
import { PlaceholderSection } from "./plugin-section";

export type PluginsFilter =
  | "all"
  | "integration"
  | "skill"
  | "marketplace"
  | "mcp"
  | "env";

const FILTERS: readonly { value: PluginsFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "integration", label: "Vercel Connect" },
  { value: "skill", label: "Skills" },
  { value: "marketplace", label: "Marketplace" },
  { value: "mcp", label: "MCP" },
  { value: "env", label: "Environment Variables" },
];

/** Connectors have no tab of their own: they only show under "All". */
type SectionKey = Exclude<PluginsFilter, "all"> | "connector";

function isShown(section: SectionKey, filter: PluginsFilter): boolean {
  return filter === "all" || filter === section;
}

export interface PluginsPageProps {
  /** First page of each paged catalog section, rendered on the server. */
  initial: Record<PagedSectionKind, CatalogPage>;
}

interface DialogTarget {
  entry: ConnectableEntry | null;
  open: boolean;
}

const CLOSED: DialogTarget = { entry: null, open: false };

/**
 * One Connect and one Manage dialog for the whole page, driven by the
 * selected entry. Closing keeps the entry until the next open so the dialog
 * content stays in place during its exit animation (the form state itself
 * unmounts with the content).
 */
function useDialogTarget() {
  const [target, setTarget] = useState<DialogTarget>(CLOSED);
  const show = useCallback((entry: CatalogEntry) => {
    if (isConnectable(entry)) {
      setTarget({ entry, open: true });
    }
  }, []);
  const setOpen = useCallback((open: boolean) => {
    setTarget((current) => ({ ...current, open }));
  }, []);
  return { target, show, setOpen };
}

/**
 * The Plugins page body: filter tabs and the sections in the reference order
 * (Vercel Connect, Skills, Marketplace, Connectors, MCP, Environment
 * Variables). Sections a filter hides stay mounted (`hidden`) so their loaded
 * rows and expanded state survive switching tabs.
 */
export function PluginsPage({ initial }: PluginsPageProps) {
  const [filter, setFilter] = useState<PluginsFilter>("all");
  const { connections } = useConnections();
  const connect = useDialogTarget();
  const manage = useDialogTarget();
  const [customOpen, setCustomOpen] = useState(false);

  const states = useMemo(
    () => ({
      integration: connectionStates("integration", connections),
      marketplace: connectionStates("marketplace", connections),
      mcp: connectionStates("mcp", connections),
    }),
    [connections],
  );
  const customServers = useMemo(
    () => customMcpEntries(connections),
    [connections],
  );
  const managed = manage.target.entry
    ? findConnection(manage.target.entry, connections)
    : undefined;

  return (
    <div className="space-y-8">
      <fieldset className="-mx-1 flex min-w-0 gap-1 overflow-x-auto px-1 pb-1">
        <legend className="sr-only">Filter plugins</legend>
        {FILTERS.map(({ value, label }) => {
          const active = filter === value;
          return (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={active ? "secondary" : "ghost"}
              aria-pressed={active}
              className={active ? undefined : "text-muted-foreground"}
              onClick={() => setFilter(value)}
            >
              {label}
            </Button>
          );
        })}
      </fieldset>

      <CatalogSection
        kind="integration"
        title="Vercel Connect"
        initial={initial.integration}
        hidden={!isShown("integration", filter)}
        states={states.integration}
        onConnect={connect.show}
        onManage={manage.show}
      />
      <PlaceholderSection
        id="plugins-skill"
        title="Skills"
        hidden={!isShown("skill", filter)}
      />
      <CatalogSection
        kind="marketplace"
        title="Marketplace"
        initial={initial.marketplace}
        hidden={!isShown("marketplace", filter)}
        states={states.marketplace}
        onConnect={connect.show}
        onManage={manage.show}
      />
      <PlaceholderSection
        id="plugins-connector"
        title="Connectors"
        hidden={!isShown("connector", filter)}
      />
      <CatalogSection
        kind="mcp"
        title="MCP"
        initial={initial.mcp}
        hidden={!isShown("mcp", filter)}
        states={states.mcp}
        pinned={customServers}
        onConnect={connect.show}
        onManage={manage.show}
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCustomOpen(true)}
          >
            <HugeiconsIcon
              icon={PlusSignIcon}
              strokeWidth={2}
              data-icon="inline-start"
            />
            Connect custom
          </Button>
        }
      />
      <PlaceholderSection
        id="plugins-env"
        title="Environment Variables"
        hidden={!isShown("env", filter)}
      />

      <ConnectDialog
        entry={connect.target.entry}
        open={connect.target.open}
        onOpenChange={connect.setOpen}
      />
      <ManageDialog
        entry={manage.target.entry}
        connection={managed}
        open={manage.target.open}
        onOpenChange={manage.setOpen}
      />
      <CustomMcpDialog open={customOpen} onOpenChange={setCustomOpen} />
    </div>
  );
}
