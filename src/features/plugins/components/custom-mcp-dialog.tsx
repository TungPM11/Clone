"use client";

import { type FormEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useConnections } from "../hooks/use-connections";
import {
  type BeginRequest,
  useGuardedDialog,
  useRequestTracker,
} from "../hooks/use-guarded-dialog";
import {
  validateHeaderName,
  validateHttpsUrl,
  validateSecret,
  validateServerName,
} from "../lib/connection-state";
import { createCustomMcp } from "../lib/plugins-api";
import { runSettled } from "../lib/run-settled";
import {
  FormErrorAlert,
  readableError,
  SECRET_HINT,
  SecretField,
  TextField,
} from "./connection-fields";

/** Field errors for the custom MCP form (null when the field is fine). */
export function customMcpErrors(values: {
  name: string;
  url: string;
  headerName: string;
  secret: string;
}) {
  const hasHeader = values.headerName !== "";
  return {
    name: validateServerName(values.name),
    url: validateHttpsUrl(values.url, { allowPrivate: false }),
    headerName: hasHeader ? validateHeaderName(values.headerName) : null,
    secret:
      hasHeader || values.secret !== "" ? validateSecret(values.secret) : null,
  };
}

function CustomMcpForm({
  onSaved,
  onCancel,
  beginRequest,
}: {
  onSaved: () => void;
  onCancel: () => void;
  beginRequest: BeginRequest;
}) {
  const { mutate } = useConnections();
  const nameRef = useRef<HTMLInputElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [headerName, setHeaderName] = useState("");
  const [secret, setSecret] = useState("");
  const track = useRequestTracker(beginRequest);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const errors = customMcpErrors({ name, url, headerName, secret });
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
        const connection = await createCustomMcp({
          name: name.trim(),
          url: url.trim(),
          ...(headerName ? { headerName } : {}),
          ...(secret ? { secret } : {}),
        });
        setSecret("");
        toast.success(`Connected ${connection.name}`);
        mutate();
        onSaved();
      },
      (error) => {
        // 409 (20 servers), 429 (rate limit) and 400 come back readable.
        setServerError(readableError(error, "Failed to add the MCP server"));
        const target = secret ? secretRef : nameRef;
        requestAnimationFrame(() => target.current?.focus());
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
          placeholder="My MCP server"
          autoFocus
          inputRef={nameRef}
        />
        <TextField
          label="Server URL"
          type="url"
          inputMode="url"
          value={url}
          onChange={setUrl}
          error={errors.url}
          readOnly={submitting}
          placeholder="https://mcp.example.com/mcp"
        />
        <TextField
          label="Header name (optional)"
          value={headerName}
          onChange={setHeaderName}
          error={errors.headerName}
          readOnly={submitting}
          placeholder="Authorization"
          description="Sent with the secret below as the value."
          showErrorWhenFilled
        />
        <SecretField
          label={headerName ? "Secret" : "Secret (optional)"}
          value={secret}
          onChange={setSecret}
          error={errors.secret}
          readOnly={submitting}
          inputRef={secretRef}
          description={SECRET_HINT}
          flagEmpty={headerName !== ""}
        />
      </FieldGroup>
      <FormErrorAlert message={serverError} />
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
          disabled={invalid || submitting}
          aria-busy={submitting || undefined}
        >
          {submitting && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Connect custom": adds a custom MCP server (https only, no private hosts). */
export function CustomMcpDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const dialog = useGuardedDialog(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={dialog.onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect custom MCP server</DialogTitle>
          <DialogDescription>
            Add a remote MCP server by its https URL. It is saved for upcoming
            agent tools; nothing connects to it yet.
          </DialogDescription>
        </DialogHeader>
        <CustomMcpForm
          onSaved={() => onOpenChange(false)}
          onCancel={() => dialog.onOpenChange(false)}
          beginRequest={dialog.beginRequest}
        />
      </DialogContent>
    </Dialog>
  );
}
