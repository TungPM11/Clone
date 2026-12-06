"use client";

import { memo, type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import {
  canShowLess,
  lessVisible,
  mergePage,
  missingPage,
  type PagedSectionKind,
  SECTION_CONFIG,
  sectionMoreLabel,
  visibleAfterMore,
} from "../lib/pagination";
import { fetchCatalogPage } from "../lib/plugins-api";
import type { CatalogEntry, CatalogPage } from "../lib/types";
import { PluginLogo } from "./plugin-logo";
import { PluginRowList, PluginSection } from "./plugin-section";

export type ConnectHandler = (entry: CatalogEntry) => void;

/**
 * One catalog row: logo, name, one-line description and "Connect". Memoized:
 * a section can hold all 1 348 Vercel Connect rows, so pass a stable
 * `onConnect` (wired in the Connect dialog step).
 */
export const CatalogRow = memo(function CatalogRow({
  entry,
  onConnect,
}: {
  entry: CatalogEntry;
  onConnect?: ConnectHandler;
}) {
  return (
    <Item role="listitem" className="rounded-none px-4 py-3">
      <ItemMedia>
        <PluginLogo entry={entry} />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="block w-full max-w-full truncate text-sm">
          {entry.name}
        </ItemTitle>
        {entry.description && (
          <ItemDescription
            className="line-clamp-none truncate"
            title={entry.description}
          >
            {entry.description}
          </ItemDescription>
        )}
      </ItemContent>
      <ItemActions>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Connect ${entry.name}`}
          onClick={onConnect ? () => onConnect(entry) : undefined}
        >
          Connect
        </Button>
      </ItemActions>
    </Item>
  );
});

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : "Couldn't load more entries";
}

/**
 * A paged catalog section (Vercel Connect, Marketplace, MCP). Starts with the
 * server-rendered first page; "Show more" loads only the rows it does not
 * have yet, "Show less" collapses to the initial rows and keeps the loaded
 * ones for the next "Show more".
 */
export function CatalogSection({
  kind,
  title,
  initial,
  hidden,
  action,
  onConnect,
}: {
  kind: PagedSectionKind;
  title: string;
  initial: CatalogPage;
  hidden?: boolean;
  /** Rendered next to the heading (e.g. MCP's "Connect custom"). */
  action?: ReactNode;
  onConnect?: ConnectHandler;
}) {
  const config = SECTION_CONFIG[kind];
  const [entries, setEntries] = useState(initial.entries);
  const [total, setTotal] = useState(initial.total);
  const [visible, setVisible] = useState(
    Math.min(config.initial, initial.total, initial.entries.length),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sectionId = `plugins-${kind}`;

  const showMore = async () => {
    if (loading) {
      return;
    }
    const target = visibleAfterMore(visible, total, config.step);
    setLoading(true);
    setError(null);
    let loaded = entries;
    try {
      for (
        let page = missingPage(loaded.length, target);
        page !== null;
        page = missingPage(loaded.length, target)
      ) {
        const result = await fetchCatalogPage(kind, page);
        setTotal(result.total);
        const merged = mergePage(loaded, result.entries);
        if (merged === loaded) {
          break; // Nothing new: the catalog is shorter than expected.
        }
        loaded = merged;
        setEntries(loaded);
      }
      setVisible(Math.min(target, loaded.length));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  };

  const showLess = () => {
    setError(null);
    setVisible(lessVisible(Math.min(config.initial, entries.length)));
    // Keep the section in view after a long list collapses above the user.
    const heading = document.getElementById(`${sectionId}-heading`);
    if (heading && heading.getBoundingClientRect().top < 0) {
      heading.scrollIntoView({ block: "start" });
    }
  };

  const moreLabel = sectionMoreLabel(config, visible, total);
  const lessAvailable = canShowLess(visible, config.initial);
  const rows = entries.slice(0, visible);

  return (
    <PluginSection id={sectionId} title={title} action={action} hidden={hidden}>
      <PluginRowList data-catalog-kind={kind}>
        {rows.map((entry) => (
          <CatalogRow key={entry.id} entry={entry} onConnect={onConnect} />
        ))}
      </PluginRowList>
      {(moreLabel || lessAvailable || error) && (
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          {moreLabel && !error && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              aria-busy={loading || undefined}
              onClick={showMore}
            >
              {loading && <Spinner data-icon="inline-start" />}
              {moreLabel}
            </Button>
          )}
          {lessAvailable && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={loading}
              onClick={showLess}
            >
              Show less
            </Button>
          )}
          {error && (
            <div className="flex items-center gap-2 text-destructive text-xs">
              <span>{error}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loading}
                onClick={showMore}
              >
                {loading && <Spinner data-icon="inline-start" />}
                Retry
              </Button>
            </div>
          )}
        </div>
      )}
    </PluginSection>
  );
}
