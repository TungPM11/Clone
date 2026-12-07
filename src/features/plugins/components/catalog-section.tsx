"use client";

import { AlertCircleIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { memo, type ReactNode, useState } from "react";
import { Badge } from "@/components/ui/badge";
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
import { isCustomMcpId } from "@/lib/plugins/rules";
import type { ConnectionState } from "../lib/connection-state";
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
import { runSettled } from "../lib/run-settled";
import type { CatalogEntry, CatalogPage } from "../lib/types";
import { PluginLogo } from "./plugin-logo";
import { PluginRowList, PluginSection } from "./plugin-section";

export type ConnectHandler = (entry: CatalogEntry) => void;

/** A row's key across sections (`kind:id`), also used by the dialog guards. */
export function rowKey(entry: Pick<CatalogEntry, "kind" | "id">): string {
  return `${entry.kind}:${entry.id}`;
}

/**
 * Moves focus to a row's action button (its label changes from "Connect" to
 * "Manage" and back, so the button that opened a dialog may be gone when the
 * dialog closes). Returns false when the row is not on screen.
 */
export function focusRowAction(
  entry: Pick<CatalogEntry, "kind" | "id">,
): boolean {
  const rows = document.querySelectorAll<HTMLElement>(
    `[data-entry-key="${CSS.escape(rowKey(entry))}"]`,
  );
  for (const row of rows) {
    if (row.closest("[hidden]")) {
      continue;
    }
    const button = row.querySelector<HTMLButtonElement>(
      "[data-slot=item-actions] button",
    );
    if (button) {
      button.focus();
      return true;
    }
  }
  return false;
}

/**
 * For a dialog's `onCloseAutoFocus`: focus goes back to the row's action
 * button; when the row is gone (a disconnected custom MCP server) it goes to
 * the "Connect custom" button, otherwise to the section heading, never to
 * the page body.
 */
export function restoreRowFocus(
  event: Event,
  entry: Pick<CatalogEntry, "kind" | "id"> | null,
): void {
  if (!entry) {
    return;
  }
  event.preventDefault();
  if (focusRowAction(entry)) {
    return;
  }
  const fallback = isCustomMcpId(entry.id)
    ? document.querySelector<HTMLElement>("[data-connect-custom]")
    : document.getElementById(`plugins-${entry.kind}-heading`);
  fallback?.focus();
}

function RowAction({
  entry,
  state,
  connectDisabled,
  onConnect,
  onManage,
}: {
  entry: CatalogEntry;
  state: ConnectionState;
  connectDisabled?: boolean;
  onConnect?: ConnectHandler;
  onManage?: ConnectHandler;
}) {
  if (state === "connected") {
    return (
      <>
        <Badge variant="secondary">
          <HugeiconsIcon
            icon={Tick02Icon}
            strokeWidth={2}
            data-icon="inline-start"
          />
          Connected
        </Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Manage ${entry.name}`}
          onClick={onManage ? () => onManage(entry) : undefined}
        >
          Manage
        </Button>
      </>
    );
  }
  if (state === "unreadable") {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Re-enter credential for ${entry.name}`}
        className="text-destructive"
        onClick={onManage ? () => onManage(entry) : undefined}
      >
        <HugeiconsIcon
          icon={AlertCircleIcon}
          strokeWidth={2}
          data-icon="inline-start"
        />
        Re-enter credential
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={`Connect ${entry.name}`}
      disabled={connectDisabled}
      onClick={onConnect ? () => onConnect(entry) : undefined}
    >
      Connect
    </Button>
  );
}

/**
 * One catalog row: logo, name, one-line description and its action
 * ("Connect", "Connected" + "Manage", or "Re-enter credential"). Memoized: a
 * section can hold all 1 348 Vercel Connect rows, so the handlers must be
 * stable and `state` is a primitive.
 */
export const CatalogRow = memo(function CatalogRow({
  entry,
  state = "none",
  connectDisabled,
  onConnect,
  onManage,
}: {
  entry: CatalogEntry;
  state?: ConnectionState;
  /** Until the user's connections are loaded (a row may already have one). */
  connectDisabled?: boolean;
  onConnect?: ConnectHandler;
  onManage?: ConnectHandler;
}) {
  return (
    <Item
      role="listitem"
      className="rounded-none px-4 py-3"
      data-connection-state={state}
      data-entry-key={rowKey(entry)}
    >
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
        <RowAction
          entry={entry}
          state={state}
          connectDisabled={connectDisabled}
          onConnect={onConnect}
          onManage={onManage}
        />
      </ItemActions>
    </Item>
  );
});

const NO_ENTRIES: readonly CatalogEntry[] = [];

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
  onManage,
  states,
  connectDisabled,
  pinned = NO_ENTRIES,
}: {
  kind: PagedSectionKind;
  title: string;
  initial: CatalogPage;
  hidden?: boolean;
  /** Rendered next to the heading (e.g. MCP's "Connect custom"). */
  action?: ReactNode;
  onConnect?: ConnectHandler;
  onManage?: ConnectHandler;
  /** Connection state by entry id, for this section's kind only. */
  states?: ReadonlyMap<string, ConnectionState>;
  /** Disables "Connect" until the user's connections are loaded. */
  connectDisabled?: boolean;
  /** Rows above the catalog rows, outside paging (custom MCP servers). */
  pinned?: readonly CatalogEntry[];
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
    await runSettled(
      async () => {
        let loaded = entries;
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
      },
      (caught) => {
        setError(errorMessage(caught));
      },
      () => {
        setLoading(false);
      },
    );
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

  // Always mounted, so screen readers announce every change (a live region
  // added together with its text is often not read).
  const status = error
    ? error
    : loading
      ? "Loading more entries"
      : `Showing ${rows.length} of ${total}`;

  return (
    <PluginSection id={sectionId} title={title} action={action} hidden={hidden}>
      <p className="sr-only" aria-live="polite">
        {status}
      </p>
      <PluginRowList data-catalog-kind={kind}>
        {[...pinned, ...rows].map((entry) => (
          <CatalogRow
            key={entry.id}
            entry={entry}
            state={states?.get(entry.id) ?? "none"}
            connectDisabled={connectDisabled}
            onConnect={onConnect}
            onManage={onManage}
          />
        ))}
      </PluginRowList>
      {(moreLabel || lessAvailable || error) && (
        <div className="flex flex-wrap items-center gap-2">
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
