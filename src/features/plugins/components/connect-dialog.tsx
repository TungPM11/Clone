"use client";

import { type FormEvent, useState } from "react";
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
import { validateHttpsUrl, validateSecret } from "../lib/connection-state";
import { putConnection } from "../lib/plugins-api";
import type { CatalogEntry, GenericConnectionKind } from "../lib/types";
import { focusRowAction } from "./catalog-section";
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
 * (the content unmounts).
 */
export function CredentialForm({
  entry,
  initialBaseUrl = "",
  submitLabel,
  successMessage,
  autoFocus,
  onSaved,
  onCancel,
}: {
  entry: ConnectableEntry;
  initialBaseUrl?: string;
  submitLabel: string;
  successMessage: string;
  autoFocus?: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { mutate } = useConnections();
  const [secret, setSecret] = useState("");
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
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
    setServerError(null);
    try {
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
      onSaved();
    } catch (error) {
      // Only the server's readable message; the typed secret stays in the input.
      setServerError(readableError(error, "Failed to save the connection"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <FieldGroup>
        <SecretField
          value={secret}
          onChange={setSecret}
          error={secretError}
          disabled={submitting}
          autoFocus={autoFocus}
        />
        {withBaseUrl && (
          <TextField
            label="Base URL (optional)"
            type="url"
            inputMode="url"
            value={baseUrl}
            onChange={setBaseUrl}
            error={urlError}
            disabled={submitting}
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
          disabled={invalid || submitting}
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
}: {
  entry: ConnectableEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open && entry !== null} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (entry && focusRowAction(entry)) {
            event.preventDefault();
          }
        }}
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
              key={`${entry.kind}:${entry.id}`}
              entry={entry}
              submitLabel="Save"
              successMessage={`Connected ${entry.name}`}
              autoFocus
              onSaved={() => onOpenChange(false)}
              onCancel={() => onOpenChange(false)}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
