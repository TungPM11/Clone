"use client";

import {
  type ChangeEvent,
  type FormEvent,
  type Ref,
  useId,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { utf8ByteLength } from "@/lib/plugins/rules";
import {
  type BeginRequest,
  useGuardedDialog,
  useRequestTracker,
} from "../hooks/use-guarded-dialog";
import { useSkills } from "../hooks/use-skills";
import { createSkill, deleteSkill, importSkillZip } from "../lib/plugins-api";
import { runSettled } from "../lib/run-settled";
import {
  formatCount,
  MAX_SKILL_CONTENT_BYTES,
  skillFileOk,
  skillFormErrors,
  skillSourceLabel,
  withSkill,
} from "../lib/skill-forms";
import type { PublicSkill } from "../lib/types";
import { ConfirmActionButton } from "./confirm-action";
import {
  FormErrorAlert,
  readableError,
  TextField,
  useTouched,
} from "./connection-fields";
import { SkillIcon } from "./plugin-logo";

/**
 * The Skills dialogs: "Create a skill", "Import from ZIP" and "Manage
 * <skill>". Names and descriptions are user data and render as text only.
 * Each dialog ignores close requests while its request runs.
 */

function TextareaField({
  label,
  value,
  onChange,
  error,
  description,
  counter,
  rows,
  readOnly,
  placeholder,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  description?: string;
  counter?: string;
  rows?: number;
  readOnly?: boolean;
  placeholder?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  const { touched, touch } = useTouched();
  const visibleError = error && (touched || value !== "") ? error : null;
  const describedBy =
    [
      description ? `${id}-description` : null,
      counter ? `${id}-counter` : null,
      visibleError ? `${id}-error` : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <Field data-invalid={visibleError ? true : undefined}>
      <div className="flex items-baseline justify-between gap-2">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {counter && (
          <span
            id={`${id}-counter`}
            className="text-muted-foreground text-xs tabular-nums"
          >
            {counter}
          </span>
        )}
      </div>
      <Textarea
        ref={inputRef}
        id={id}
        value={value}
        rows={rows}
        readOnly={readOnly}
        placeholder={placeholder}
        className="field-sizing-fixed max-h-72 resize-y"
        aria-invalid={visibleError ? true : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        onBlur={touch}
      />
      {description && (
        <FieldDescription id={`${id}-description`}>
          {description}
        </FieldDescription>
      )}
      {visibleError && (
        <FieldError id={`${id}-error`}>{visibleError}</FieldError>
      )}
    </Field>
  );
}

function SubmitFooter({
  submitting,
  disabled,
  label,
  onCancel,
}: {
  submitting: boolean;
  disabled: boolean;
  label: string;
  onCancel: () => void;
}) {
  return (
    <DialogFooter>
      <Button
        type="button"
        variant="outline"
        onClick={onCancel}
        disabled={submitting}
      >
        Cancel
      </Button>
      <Button
        type="submit"
        disabled={disabled || submitting}
        aria-busy={submitting || undefined}
      >
        {submitting && <Spinner data-icon="inline-start" />}
        {label}
      </Button>
    </DialogFooter>
  );
}

// Create a skill

function CreateSkillForm({
  onSaved,
  onCancel,
  beginRequest,
}: {
  onSaved: () => void;
  onCancel: () => void;
  beginRequest: BeginRequest;
}) {
  const { mutate } = useSkills();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState("");
  const track = useRequestTracker(beginRequest);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const errors = skillFormErrors({ name, description, content });
  const invalid = Object.values(errors).some((e) => e !== null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (invalid || submitting) {
      return;
    }
    setSubmitting(true);
    const endRequest = track();
    setServerError(null);
    await runSettled(
      async () => {
        const skill = await createSkill({
          name: name.trim(),
          description: description.trim(),
          content,
        });
        await mutate((data) => withSkill(data, skill), { revalidate: false });
        toast.success(`Created ${skill.name}`);
        onSaved();
      },
      (error) => {
        setServerError(readableError(error, "Failed to create the skill"));
        requestAnimationFrame(() => nameRef.current?.focus());
      },
      () => {
        setSubmitting(false);
        endRequest();
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <FieldGroup>
        <TextField
          label="Name"
          value={name}
          onChange={setName}
          error={errors.name}
          readOnly={submitting}
          placeholder="My conventions"
          autoFocus
          inputRef={nameRef}
        />
        <TextareaField
          label="Description (optional)"
          value={description}
          onChange={setDescription}
          error={errors.description}
          readOnly={submitting}
          rows={2}
          placeholder="When HPT should use this skill"
        />
        <TextareaField
          label="Instructions"
          value={content}
          onChange={setContent}
          error={errors.content}
          readOnly={submitting}
          rows={8}
          counter={`${formatCount(utf8ByteLength(content))} / ${formatCount(MAX_SKILL_CONTENT_BYTES)} bytes`}
          description="Markdown is stored as written. A short excerpt goes into HPT's prompt."
          placeholder={"# My conventions\n\nUse Tailwind utility classes..."}
        />
      </FieldGroup>
      <FormErrorAlert message={serverError} />
      <SubmitFooter
        submitting={submitting}
        disabled={invalid}
        label="Create"
        onCancel={onCancel}
      />
    </form>
  );
}

export function CreateSkillDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const dialog = useGuardedDialog(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={dialog.onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>Create a skill</DialogTitle>
          <DialogDescription>
            Instructions HPT follows when it generates. Enabled skills are added
            to the prompt as a short excerpt.
          </DialogDescription>
        </DialogHeader>
        <CreateSkillForm
          onSaved={() => onOpenChange(false)}
          onCancel={() => dialog.onOpenChange(false)}
          beginRequest={dialog.beginRequest}
        />
      </DialogContent>
    </Dialog>
  );
}

// Import from ZIP

function ImportSkillForm({
  onSaved,
  onCancel,
  beginRequest,
}: {
  onSaved: () => void;
  onCancel: () => void;
  beginRequest: BeginRequest;
}) {
  const { mutate } = useSkills();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const track = useRequestTracker(beginRequest);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const fileError = file ? skillFileOk(file) : null;

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.[0] ?? null);
    setServerError(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!file || fileError || submitting) {
      return;
    }
    setSubmitting(true);
    const endRequest = track();
    setServerError(null);
    await runSettled(
      async () => {
        const skill = await importSkillZip(file);
        await mutate((data) => withSkill(data, skill), { revalidate: false });
        toast.success(`Imported ${skill.name}`);
        onSaved();
      },
      (error) => {
        // SkillZipError messages ("The ZIP has no SKILL.md file", ...).
        setServerError(readableError(error, "Failed to import the skill"));
        requestAnimationFrame(() => inputRef.current?.focus());
      },
      () => {
        setSubmitting(false);
        endRequest();
      },
    );
  };

  const describedBy = [`${id}-description`, fileError ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <FieldGroup>
        <Field data-invalid={fileError ? true : undefined}>
          <FieldLabel htmlFor={id}>ZIP file</FieldLabel>
          <Input
            ref={inputRef}
            id={id}
            name="skill-zip"
            type="file"
            accept=".zip,application/zip"
            disabled={submitting}
            aria-invalid={fileError ? true : undefined}
            aria-describedby={describedBy}
            onChange={pick}
          />
          <FieldDescription id={`${id}-description`}>
            A .zip of at most 1 MB holding one SKILL.md (name and description in
            its front matter).
          </FieldDescription>
          {fileError && <FieldError id={`${id}-error`}>{fileError}</FieldError>}
        </Field>
      </FieldGroup>
      <FormErrorAlert message={serverError} />
      <SubmitFooter
        submitting={submitting}
        disabled={!file || fileError !== null}
        label="Import"
        onCancel={onCancel}
      />
    </form>
  );
}

export function ImportSkillDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const dialog = useGuardedDialog(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={dialog.onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>Import from ZIP</DialogTitle>
          <DialogDescription>
            Upload a skill packaged as a ZIP file. Only its SKILL.md is read.
          </DialogDescription>
        </DialogHeader>
        <ImportSkillForm
          onSaved={() => onOpenChange(false)}
          onCancel={() => dialog.onOpenChange(false)}
          beginRequest={dialog.beginRequest}
        />
      </DialogContent>
    </Dialog>
  );
}

// Manage <skill>

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
}

export function ManageSkillDialog({
  skill,
  open,
  toggling,
  onOpenChange,
  onDone,
  onToggle,
  onCloseAutoFocus,
}: {
  skill: PublicSkill | undefined;
  open: boolean;
  /** A toggle request for this skill is in flight. */
  toggling: boolean;
  /** User closes; ignored while deleting. */
  onOpenChange: (open: boolean) => void;
  /** The skill with this id was deleted. */
  onDone: (skillId: string) => void;
  onToggle: (skill: PublicSkill, enabled: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { mutate } = useSkills();
  const dialog = useGuardedDialog(onOpenChange);
  const switchId = useId();

  return (
    <Dialog
      open={open && skill !== undefined}
      onOpenChange={dialog.onOpenChange}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {skill && (
          <>
            <DialogHeader className="flex-row items-center gap-3">
              <SkillIcon />
              <div className="grid min-w-0 gap-0.5">
                <DialogTitle className="truncate">
                  Manage {skill.name}
                </DialogTitle>
                <DialogDescription className="line-clamp-3 break-words">
                  {skill.description || "No description."}
                </DialogDescription>
              </div>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Source</dt>
              <dd>
                <Badge variant="outline">
                  {skillSourceLabel(skill.source)}
                </Badge>
              </dd>
              <dt className="text-muted-foreground">Size</dt>
              <dd>{formatCount(skill.contentChars)} characters</dd>
              <dt className="text-muted-foreground">Updated</dt>
              <dd>{formatDate(skill.updatedAt)}</dd>
            </dl>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={switchId} className="grid gap-0.5 text-xs">
                <span className="font-medium">Enabled</span>
                <span className="text-muted-foreground">
                  Added to HPT's prompt as a short excerpt.
                </span>
              </label>
              <Switch
                id={switchId}
                checked={skill.enabled}
                disabled={toggling || dialog.busy}
                aria-busy={toggling || undefined}
                onCheckedChange={(checked) => onToggle(skill, checked)}
              />
            </div>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <p className="text-muted-foreground text-xs">
                {skill.source === "catalog"
                  ? "Remove the stored copy; you can connect it again later."
                  : "Remove this skill from your account."}
              </p>
              <ConfirmActionButton
                label="Delete"
                ariaLabel={`Delete ${skill.name}`}
                title={`Delete ${skill.name}?`}
                description="The skill is removed and no longer added to HPT's prompt. This cannot be undone."
                fallbackError="Failed to delete the skill"
                beginRequest={dialog.beginRequest}
                action={async () => {
                  await deleteSkill(skill.id);
                  await mutate(
                    (data) => ({
                      skills: (data?.skills ?? []).filter(
                        (s) => s.id !== skill.id,
                      ),
                    }),
                    { revalidate: false },
                  );
                  toast.success(`Deleted ${skill.name}`);
                }}
                onDone={() => onDone(skill.id)}
              />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
