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
import { validateHttpsUrl, validateSecret } from "../lib/connection-state";
import { putConnection } from "../lib/plugins-api";
import { runSettled } from "../lib/run-settled";
import type { CatalogEntry, GenericConnectionKind } from "../lib/types";
import { restoreRowFocus, rowKey } from "./catalog-section";
import {
  FormErrorAlert,
  readableError,
  SecretField,
  TextField,
} from "./connection-fields";
import { PluginLogo } from "./plugin-logo";

/** Entries the generic connections route accepts. */
export type ConnectableEntry = CatalogEntry & { kind: GenericConnectionKind };

export function isConnectable(entry: CatalogEntry): entry is ConnectableEntry {
  return (
    entry.kind === "integration" ||
    entry.kind === "marketplace" ||
    entry.kind === "mcp"
  );
}

/** Vercel Connect and Marketplace entries may carry an optional base URL. */
export function takesBaseUrl(kind: GenericConnectionKind): boolean {
  return kind === "integration" || kind === "marketplace";
}

export function baseUrlError(value: string): string | null {
  return value.trim() === ""
    ? null
    : validateHttpsUrl(value, { allowPrivate: false });
}

/**
 * The credential form shared by Connect and Manage ("Replace credential"):
 * one write-only secret plus, for integrations and Marketplace entries, an
 * optional https base URL. The secret exists only in this component's state;
 * it is cleared after a successful save and dropped when the dialog closes
 * (the content unmounts). While saving, the inputs are read-only and the
 * owning dialog ignores close requests (`beginRequest`); after a failure the
 * focus goes back to the credential input.
 */
export function CredentialForm({
  entry,
  initialBaseUrl = "",
  submitLabel,
  successMessage,
  autoFocus,
  onSaved,
  onCancel,
  beginRequest,
  locked = false,
}: {
  entry: ConnectableEntry;
  initialBaseUrl?: string;
  submitLabel: string;
  successMessage: string;
  autoFocus?: boolean;
  /** Called with the saved entry's row key. */
  onSaved: (key: string) => void;
  onCancel: () => void;
  beginRequest?: BeginRequest;
  /** Another request of the dialog runs (e.g. Disconnect): no save may start. */
  locked?: boolean;
}) {
  const { mutate } = useConnections();
  const secretRef = useRef<HTMLInputElement>(null);
  const [secret, setSecret] = useState("");
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
  const track = useRequestTracker(beginRequest);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const withBaseUrl = takesBaseUrl(entry.kind);

  const secretError = validateSecret(secret);
  const urlError = withBaseUrl ? baseUrlError(baseUrl) : null;
  const invalid = secretError !== null || urlError !== null;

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
        const trimmedUrl = baseUrl.trim();
        await putConnection(entry.kind, entry.id, {
          secret,
          ...(withBaseUrl && trimmedUrl
            ? { config: { baseUrl: trimmedUrl } }
            : {}),
        });
        setSecret("");
        toast.success(successMessage);
        mutate();
        onSaved(rowKey(entry));
      },
      (error) => {
        // Only the server's readable message; the typed secret stays in the input.
        setServerError(readableError(error, "Failed to save the connection"));
        requestAnimationFrame(() => secretRef.current?.focus());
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
        <SecretField
          value={secret}
          onChange={setSecret}
          error={secretError}
          readOnly={submitting}
          autoFocus={autoFocus}
          inputRef={secretRef}
        />
        {withBaseUrl && (
          <TextField
            label="Base URL (optional)"
            type="url"
            inputMode="url"
            value={baseUrl}
            onChange={setBaseUrl}
            error={urlError}
            readOnly={submitting}
            placeholder="https://api.example.com"
          />
        )}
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
          disabled={invalid || submitting || locked}
          aria-busy={submitting || undefined}
        >
          {submitting && <Spinner data-icon="inline-start" />}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Connect <name>": saves a credential for a catalog entry. */
export function ConnectDialog({
  entry,
  open,
  onOpenChange,
  onSaved,
}: {
  entry: ConnectableEntry | null;
  open: boolean;
  /** User closes (Escape, overlay, Cancel); ignored while saving. */
  onOpenChange: (open: boolean) => void;
  /** A save finished for the entry with this row key. */
  onSaved: (key: string) => void;
}) {
  const dialog = useGuardedDialog(onOpenChange);
  return (
    <Dialog open={open && entry !== null} onOpenChange={dialog.onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={(event) => restoreRowFocus(event, entry)}
      >
        {entry && (
          <>
            <DialogHeader className="flex-row items-center gap-3">
              <PluginLogo entry={entry} />
              <div className="grid min-w-0 gap-0.5">
                <DialogTitle className="truncate">
                  Connect {entry.name}
                </DialogTitle>
                <DialogDescription className="line-clamp-2">
                  {entry.description ||
                    "Paste an API key or token for this service."}
                </DialogDescription>
              </div>
            </DialogHeader>
            <CredentialForm
              key={rowKey(entry)}
              entry={entry}
              submitLabel="Save"
              successMessage={`Connected ${entry.name}`}
              autoFocus
              onSaved={onSaved}
              onCancel={() => dialog.onOpenChange(false)}
              beginRequest={dialog.beginRequest}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
