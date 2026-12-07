"use client";

import { Add01Icon, FilterIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ListToolbar } from "@/components/layout/list-toolbar";
import { LoadErrorState } from "@/components/load-states";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatRelativeTime } from "@/lib/format-relative-time";
import { useProjects } from "../hooks/use-projects";
import { projectPath } from "../lib/api";
import type { ProjectGroup } from "../lib/group";
import { useProjectMenu } from "./item-menus";
import { ButtonMenu } from "./menu";
import { ProjectDialog } from "./name-dialog";

const MAX_RECENT = 5;

function Row({ group }: { group: ProjectGroup }) {
  const menu = useProjectMenu(group.project);
  const count = group.chats.length;
  return (
    <li className="flex items-center gap-2 border-b p-4 last:border-b-0">
      <Link href={projectPath(group.project.id)} className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm">
          {group.project.name}
        </span>
        <span className="block text-muted-foreground text-xs">
          Chưa publish · {count} {count === 1 ? "chat" : "chats"} ·{" "}
          {formatRelativeTime(new Date(group.activity))}
        </span>
      </Link>
      <ButtonMenu
        label={`Actions for ${group.project.name}`}
        entries={menu.listEntries}
      />
      {menu.dialogs}
    </li>
  );
}

export function ProjectsBrowser() {
  const router = useRouter();
  const { groups, isLoading, error } = useProjects();
  const [query, setQuery] = useState("");
  const [recentOnly, setRecentOnly] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  if (error) {
    return <LoadErrorState title="Couldn't load your projects" />;
  }
  if (isLoading) {
    return <Spinner className="mx-auto size-5" />;
  }

  const wanted = query.trim().toLowerCase();
  const shown = (recentOnly ? groups.slice(0, MAX_RECENT) : groups).filter(
    (group) => group.project.name.toLowerCase().includes(wanted),
  );

  return (
    <>
      <ListToolbar
        search={
          <SearchField
            value={query}
            onValueChange={setQuery}
            placeholder="Search Projects"
          />
        }
        action={
          <div className="flex gap-2">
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
                variant="outline"
                size="icon"
                aria-label="Filter projects"
              >
                <HugeiconsIcon icon={FilterIcon} strokeWidth={2} />
              </Button>
            </ButtonMenu>
            <ButtonMenu
              label="Add a project"
              entries={[
                { label: "New project", onSelect: () => setIsCreating(true) },
                { label: "Start from Git" },
                { label: "Start from template" },
              ]}
            >
              <Button size="icon" aria-label="Add a project">
                <HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
              </Button>
            </ButtonMenu>
          </div>
        }
      />
      {shown.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground text-sm">
          {groups.length === 0 ? "No projects yet" : "No projects match"}
        </p>
      ) : (
        <ul className="rounded-xl border">
          {shown.map((group) => (
            <Row key={group.project.id} group={group} />
          ))}
        </ul>
      )}
      <ProjectDialog
        open={isCreating}
        onOpenChange={setIsCreating}
        onDone={(project) => router.push(projectPath(project.id))}
      />
    </>
  );
}
