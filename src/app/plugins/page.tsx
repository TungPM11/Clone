import type { Metadata } from "next";
import { Suspense } from "react";
import { AppHeader } from "@/components/layout/app-header";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { PluginsPage } from "@/features/plugins/components/plugins-page";
import { PluginsSkeleton } from "@/features/plugins/components/plugins-skeleton";
import {
  initialRowsFor,
  type PagedSectionKind,
} from "@/features/plugins/lib/pagination";
import type { CatalogPage } from "@/features/plugins/lib/types";
import { requireSessionUserId } from "@/server/auth/session";
import { listCatalog } from "@/server/plugins/catalog";

export const metadata: Metadata = { title: "Plugins" };

function firstPage(kind: PagedSectionKind): CatalogPage {
  return listCatalog(kind, { offset: 0, limit: initialRowsFor(kind) });
}

/** Skills (5) and Connectors (2) are small: every entry is rendered at once. */
function allEntries(kind: "skill" | "connector") {
  return listCatalog(kind, { offset: 0, limit: 100 }).entries;
}

async function PluginsContent() {
  await requireSessionUserId();

  return (
    <PluginsPage
      initial={{
        integration: firstPage("integration"),
        marketplace: firstPage("marketplace"),
        mcp: firstPage("mcp"),
      }}
      skills={allEntries("skill")}
      connectors={allEntries("connector")}
    />
  );
}

export default function PluginsRoute() {
  return (
    <PageContainer header={<AppHeader />}>
      <PageHeader
        title="Plugins"
        description="Enabled skills are added to the prompt, and a custom MCP server's read-only tools can be used when the model supports tools. Other connections and environment variables are saved for upcoming features."
      />
      <Suspense fallback={<PluginsSkeleton />}>
        <PluginsContent />
      </Suspense>
    </PageContainer>
  );
}
