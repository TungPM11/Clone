"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { PagedSectionKind } from "../lib/pagination";
import type { CatalogPage } from "../lib/types";
import { CatalogSection } from "./catalog-section";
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

/**
 * The Plugins page body: filter tabs and the sections in the reference order
 * (Vercel Connect, Skills, Marketplace, Connectors, MCP, Environment
 * Variables). Sections a filter hides stay mounted (`hidden`) so their loaded
 * rows and expanded state survive switching tabs.
 */
export function PluginsPage({ initial }: PluginsPageProps) {
  const [filter, setFilter] = useState<PluginsFilter>("all");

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
      />
      <PlaceholderSection
        id="plugins-env"
        title="Environment Variables"
        hidden={!isShown("env", filter)}
      />
    </div>
  );
}
