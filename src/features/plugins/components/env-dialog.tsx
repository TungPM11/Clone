"use client";

import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useEnvVars } from "../hooks/use-env-vars";
import {
  type BeginRequest,
  useGuardedDialog,
  useRequestTracker,
} from "../hooks/use-guarded-dialog";
import { finishEditing } from "../lib/dialog-guard";
import {
  envScreenFor,
  MAX_ENV_VARS,
  NPM_VARIABLES,
  splitEnvVars,
  validateEnvName,
  validateEnvValue,
} from "../lib/env-screens";
import { deleteEnvVar, putEnvVar } from "../lib/plugins-api";
import { runSettled } from "../lib/run-settled";
import type { PublicEnvVar } from "../lib/types";
import { ConfirmActionButton } from "./confirm-action";
import {
  FormErrorAlert,
  readableError,
  SECRET_INPUT_PROPS,
  SecretField,
  TextField,
} from "./connection-fields";
import { LoadError } from "./load-error";
import { formatDate } from "./skill-dialogs";

export type EnvScreen = "npm" | "general";

const VALUE_HINT = "Encrypted at rest, never shown again";

/**
 * NPM_RC is a multi-line file: a textarea with the same no-autofill opt-outs,
 * its characters masked while typing with `-webkit-text-security` (a
 * browser without it shows the text; the note says what to expect).
 */
function SecretTextareaField({
  label,
  value,
  onChange,
  error,
  readOnly,
  autoFocus,
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  readOnly?: boolean;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Textarea
        ref={inputRef}
        id={id}
        name="plugin-env-value"
        rows={5}
        value={value}
        readOnly={readOnly}
        autoFocus={autoFocus}
        placeholder="//registry.npmjs.org/:_authToken=..."
        className="field-sizing-fixed max-h-60 resize-y font-mono [-webkit-text-security:disc] placeholder:[-webkit-text-security:none]"
        {...SECRET_INPUT_PROPS}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-description${error ? ` ${id}-error` : ""}`}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldDescription id={`${id}-description`}>
        Hidden while typing. {VALUE_HINT}
      </FieldDescription>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </Field>
  );
}

/** The Add form's name check: valid, not an npm name, not taken. */
function newNameError(name: string, taken: readonly string[]): string | null {
  const error = validateEnvName(name);
  if (error) {
    return error;
  }
  if (envScreenFor(name) === "npm") {
    return "Manage NPM_TOKEN and NPM_RC from the npm row";
  }
  return taken.includes(name) ? "This variable exists: use Replace" : null;
}

/**
 * Sets one variable's value. With `fixedName` the name is given (Replace,
 * npm); otherwise a name field is shown (Add variable). The value is
 * write-only: it starts empty, lives only in this form's state and is
 * cleared after saving.
 */
function EnvValueForm({
  fixedName,
  multiline,
  submitLabel,
  takenNames,
  autoFocusName,
  locked,
  onSaved,
  onCancel,
  beginRequest,
}: {
  fixedName?: string;
  multiline?: boolean;
  submitLabel: string;
  /** Names the Add form must not reuse (they belong elsewhere or exist). */
  takenNames?: readonly string[];
  /** Focus the name field on mount (the Add form after a save). */
  autoFocusName?: boolean;
  /** Another request of the dialog runs: no second save may start. */
  locked: boolean;
  onSaved: () => void;
  onCancel?: () => void;
  beginRequest: BeginRequest;
}) {
  const { mutate } = useEnvVars();
  const nameRef = useRef<HTMLInputElement>(null);
  const valueInputRef = useRef<HTMLInputElement>(null);
  const valueAreaRef = useRef<HTMLTextAreaElement>(null);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const track = useRequestTracker(beginRequest);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const target = fixedName ?? name;
  const nameError = fixedName ? null : newNameError(name, takenNames ?? []);
  const valueError = validateEnvValue(value);
  const invalid = nameError !== null || valueError !== null;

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
        await putEnvVar(target, value);
        setValue("");
        setName("");
        toast.success(`Saved ${target}`);
        await mutate();
        onSaved();
      },
      (error) => {
        setServerError(readableError(error, "Failed to save the variable"));
        requestAnimationFrame(() =>
          (fixedName
            ? (valueAreaRef.current ?? valueInputRef.current)
            : nameRef.current
          )?.focus(),
        );
      },
      () => {
        setSubmitting(false);
        endRequest();
      },
    );
  };

  const valueLabel = fixedName ? `New value for ${fixedName}` : "Value";

  return (
    <form onSubmit={submit} noValidate className="grid gap-3">
      <FieldGroup className="gap-3">
        {!fixedName && (
          <TextField
            label="Name"
            value={name}
            onChange={setName}
            error={nameError}
            readOnly={submitting}
            placeholder="API_BASE_URL"
            autoFocus={autoFocusName}
            inputRef={nameRef}
            showErrorWhenFilled
          />
        )}
        {multiline ? (
          <SecretTextareaField
            label={valueLabel}
            value={value}
            onChange={setValue}
            error={valueError}
            readOnly={submitting}
            autoFocus
            inputRef={valueAreaRef}
          />
        ) : (
          <SecretField
            label={valueLabel}
            name="plugin-env-value"
            value={value}
            onChange={setValue}
            error={valueError}
            readOnly={submitting}
            autoFocus={Boolean(fixedName)}
            inputRef={valueInputRef}
            placeholder="Value (may be empty)"
            description={VALUE_HINT}
          />
        )}
      </FieldGroup>
      <FormErrorAlert message={serverError} />
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={submitting}
          >
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          size="sm"
          disabled={invalid || submitting || locked}
          aria-busy={submitting || undefined}
        >
          {submitting && <Spinner data-icon="inline-start" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** One variable: name, masked state, date, Replace/Set and Delete. */
function EnvVarRow({
  name,
  variable,
  multiline,
  editing,
  busy,
  onEdit,
  onSaved,
  beginRequest,
}: {
  name: string;
  variable: PublicEnvVar | undefined;
  multiline?: boolean;
  editing: boolean;
  /** A request of the dialog runs: no other action may start. */
  busy: boolean;
  /** Opens (name) or cancels (null) the editor; ignored while busy. */
  onEdit: (name: string | null) => void;
  /** The save for `name` finished (closes only if still editing it). */
  onSaved: (name: string) => void;
  beginRequest: BeginRequest;
}) {
  const { mutate } = useEnvVars();
  // After a save the form closes: focus goes back to this row's Replace
  // button once the dialog is idle again (a disabled button cannot take it).
  const actionRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (refocus.current && !(editing || busy)) {
      refocus.current = false;
      actionRef.current?.focus();
    }
  }, [editing, busy]);
  return (
    <li className="grid gap-2 py-3" data-env-name={name}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium font-mono text-xs">
              {name}
            </span>
            {variable?.status === "unreadable" && (
              <Badge variant="destructive" data-env-unreadable="">
                <HugeiconsIcon
                  icon={AlertCircleIcon}
                  strokeWidth={2}
                  data-icon="inline-start"
                />
                Unreadable, replace it
              </Badge>
            )}
          </span>
          <span className="text-muted-foreground text-xs">
            {variable ? (
              <>
                <span aria-hidden="true">{variable.masked}</span>
                <span className="sr-only">Value hidden</span>
                {" · "}Updated {formatDate(variable.updatedAt)}
              </>
            ) : (
              "Not set"
            )}
          </span>
        </div>
        {!editing && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            ref={actionRef}
            data-env-action=""
            aria-label={`${variable ? "Replace" : "Set"} ${name}`}
            disabled={busy}
            onClick={() => onEdit(name)}
          >
            {variable ? "Replace" : "Set"}
          </Button>
        )}
        {variable && !editing && (
          <ConfirmActionButton
            label="Delete"
            size="sm"
            ariaLabel={`Delete ${name}`}
            title={`Delete ${name}?`}
            description="The stored value is deleted. This cannot be undone."
            fallbackError="Failed to delete the variable"
            disabled={busy}
            beginRequest={beginRequest}
            action={async () => {
              await deleteEnvVar(name);
              toast.success(`Deleted ${name}`);
              await mutate();
            }}
          />
        )}
      </div>
      {editing && (
        <EnvValueForm
          key={name}
          fixedName={name}
          multiline={multiline}
          submitLabel="Save"
          locked={busy}
          onSaved={() => {
            refocus.current = true;
            onSaved(name);
          }}
          onCancel={() => onEdit(null)}
          beginRequest={beginRequest}
        />
      )}
    </li>
  );
}

/**
 * "Manage npm" (exactly NPM_TOKEN and NPM_RC) and "Manage Environment
 * Variables" (every other variable, plus "Add variable"). Values are never
 * shown: set variables read `********`.
 */
export function EnvDialog({
  screen,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  screen: EnvScreen;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { variables, loaded, error, isValidating, mutate } = useEnvVars();
  const dialog = useGuardedDialog(onOpenChange);
  const [editing, setEditing] = useState<string | null>(null);
  // A new Add form after each save: empty, untouched (no "Enter a name").
  const [addRound, setAddRound] = useState(0);
  // While any request runs, the open editor stays as it is.
  const edit = (name: string | null) => {
    if (!dialog.busy) {
      setEditing(name);
    }
  };
  const saved = (name: string) =>
    setEditing((current) => finishEditing(current, name));
  const { npm, general } = splitEnvVars(variables);
  const atLimit = variables.length >= MAX_ENV_VARS;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        dialog.onOpenChange(next);
        if (!(next || dialog.busy)) {
          setEditing(null);
        }
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>
            {screen === "npm" ? "Manage npm" : "Manage Environment Variables"}
          </DialogTitle>
          <DialogDescription>
            {screen === "npm"
              ? "A shared NPM_TOKEN or NPM_RC to install private packages. Not applied to builds yet (the sandbox has no network)."
              : "Variables saved for upcoming features. Values are encrypted and never shown again."}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <LoadError
            message={`${error.message}. Your variables could not be loaded.`}
            retrying={isValidating}
            onRetry={() => mutate()}
          />
        )}
        {!(loaded || error) && (
          <p className="flex items-center gap-2 text-muted-foreground text-xs">
            <Spinner /> Loading variables
          </p>
        )}
        {loaded && screen === "npm" && (
          <ul className="divide-y">
            {NPM_VARIABLES.map((name) => (
              <EnvVarRow
                key={name}
                name={name}
                variable={npm.find((v) => v.name === name)}
                multiline={name === "NPM_RC"}
                editing={editing === name}
                onEdit={edit}
                onSaved={saved}
                busy={dialog.busy}
                beginRequest={dialog.beginRequest}
              />
            ))}
          </ul>
        )}
        {loaded && screen === "general" && (
          <>
            {general.length === 0 ? (
              <p className="text-muted-foreground text-xs">No variables yet.</p>
            ) : (
              <ul className="divide-y">
                {general.map((variable) => (
                  <EnvVarRow
                    key={variable.name}
                    name={variable.name}
                    variable={variable}
                    editing={editing === variable.name}
                    onEdit={edit}
                    onSaved={saved}
                    busy={dialog.busy}
                    beginRequest={dialog.beginRequest}
                  />
                ))}
              </ul>
            )}
            <Separator />
            <section aria-labelledby="env-add-heading" className="grid gap-3">
              <h3 id="env-add-heading" className="font-medium text-xs">
                Add variable
              </h3>
              {atLimit ? (
                <p className="text-muted-foreground text-xs">
                  You can store up to {MAX_ENV_VARS} variables.
                </p>
              ) : (
                <EnvValueForm
                  key={addRound}
                  submitLabel="Add"
                  takenNames={general.map((v) => v.name)}
                  autoFocusName={addRound > 0}
                  locked={dialog.busy}
                  onSaved={() => setAddRound((n) => n + 1)}
                  beginRequest={dialog.beginRequest}
                />
              )}
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
