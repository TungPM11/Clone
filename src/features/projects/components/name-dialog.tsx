"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ChatDialog } from "@/features/chats/components/chat-selector/chat-dialog";
import { createProject, PROJECTS_CACHE_KEY, renameProject } from "../lib/api";
import type { ProjectSummary } from "../lib/group";

interface ProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Renames this project; without it a new one is created. */
  project?: ProjectSummary;
  onDone?: (project: ProjectSummary) => void;
}

function NameForm({ onOpenChange, project, onDone }: ProjectDialogProps) {
  const { mutate } = useSWRConfig();
  const [name, setName] = useState(project?.name ?? "");
  const [isPending, setIsPending] = useState(false);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed || isPending) {
      return;
    }
    setIsPending(true);
    const request = project
      ? renameProject(project.id, trimmed)
      : createProject(trimmed);
    const saved = await request.catch((error: Error) => {
      toast.error(error.message);
      return null;
    });
    setIsPending(false);
    if (saved) {
      await mutate(PROJECTS_CACHE_KEY);
      onOpenChange(false);
      onDone?.(saved);
    }
  };

  return (
    <ChatDialog
      open
      onOpenChange={onOpenChange}
      isPending={isPending}
      title={project ? "Rename project" : "New project"}
      description="A project groups the chats that work on the same site."
      confirmLabel={project ? "Save" : "Create"}
      pendingLabel="Saving..."
      onConfirm={save}
      confirmDisabled={!name.trim()}
    >
      <Field>
        <FieldLabel htmlFor="project-name">Name</FieldLabel>
        <Input
          id="project-name"
          placeholder="my-profile"
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              save();
            }
          }}
        />
      </Field>
    </ChatDialog>
  );
}

/** Mounted only while open, so the field starts fresh each time. */
export function ProjectDialog(props: ProjectDialogProps) {
  return props.open ? <NameForm {...props} /> : null;
}
