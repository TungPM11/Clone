"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  GitBranchIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useProjects } from "../hooks/use-projects";
import { newChatPath } from "../lib/api";
import type { ProjectSummary } from "../lib/group";
import { CommandDialog } from "./command-dialog";
import { ButtonMenu, NOT_YET, notYet } from "./menu";
import { ProjectDialog } from "./name-dialog";

/** Chooses where the new chat goes: a project, or the drafts. */
export function ProjectPicker({
  project,
  variant = "composer",
}: {
  project: ProjectSummary | undefined;
  variant?: "composer" | "heading";
}) {
  const router = useRouter();
  const { projects } = useProjects();
  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const label = project?.name ?? "New draft";
  const chevron = (
    <HugeiconsIcon
      icon={ArrowDown01Icon}
      strokeWidth={2}
      data-icon="inline-end"
    />
  );

  return (
    <>
      {variant === "heading" ? (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="flex items-center gap-1"
        >
          {label}
          {chevron}
        </button>
      ) : (
        <>
          <ButtonMenu
            label="Add to the prompt"
            entries={[
              { label: "Import from..." },
              { label: "Generate Images" },
              { label: "Plugins" },
              { label: "Design Systems" },
              { label: "Instructions" },
              { label: "Auto Permissions" },
            ]}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Add to the prompt"
            >
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
            </Button>
          </ButtonMenu>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsOpen(true)}
            className="max-w-40"
            aria-label={`Project: ${label}`}
          >
            <span className="truncate">{label}</span>
            {chevron}
          </Button>
          {project && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={NOT_YET}
              onClick={notYet}
            >
              <HugeiconsIcon
                icon={GitBranchIcon}
                strokeWidth={2}
                data-icon="inline-start"
              />
              main
            </Button>
          )}
        </>
      )}
      <CommandDialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title="Choose a project"
        placeholder="Search projects"
        commands={[
          {
            key: "draft",
            label: "New draft",
            group: "Start in",
            always: true,
            run: () => router.push("/"),
          },
          ...projects.map((item) => ({
            key: item.id,
            label: item.id === project?.id ? `${item.name} ✓` : item.name,
            group: "Projects",
            run: () => router.push(newChatPath(item.id)),
          })),
          {
            key: "create",
            label: "Create new project",
            group: "More",
            always: true,
            run: () => setIsCreating(true),
          },
        ]}
      />
      <ProjectDialog
        open={isCreating}
        onOpenChange={setIsCreating}
        onDone={(created) => router.push(newChatPath(created.id))}
      />
    </>
  );
}
