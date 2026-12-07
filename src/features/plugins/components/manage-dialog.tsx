"use client";

import { AlertCircleIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { useConnections } from "../hooks/use-connections";
import {
  type BeginRequest,
  useGuardedDialog,
  useRequestTracker,
} from "../hooks/use-guarded-dialog";
import { isCustomMcpId } from "../lib/connection-state";
import { deleteConnection } from "../lib/plugins-api";
import { runSettled } from "../lib/run-settled";
import type { PublicConnection } from "../lib/types";
import { restoreRowFocus, rowKey } from "./catalog-section";
import { type ConnectableEntry, CredentialForm } from "./connect-dialog";
import { FormErrorAlert, readableError } from "./connection-fields";
import { PluginLogo } from "./plugin-logo";

export const UNREADABLE_EXPLANATION =
  "This credential can no longer be decrypted (the server secret changed). Enter it again.";

export function StatusBadge({
  status,
}: {
  status: PublicConnection["status"];
}) {
  return status === "connected" ? (
    <Badge variant="secondary">
      <HugeiconsIcon
        icon={Tick02Icon}
        strokeWidth={2}
        data-icon="inline-start"
      />
      Connected
    </Badge>
  ) : (
    <Badge variant="destructive">
      <HugeiconsIcon
        icon={AlertCircleIcon}
        strokeWidth={2}
        data-icon="inline-start"
      />
      Unreadable
    </Badge>
  );
}

/** Non-secret settings stored with the connection. */
function ConfigSummary({
  entry,
  connection,
}: {
  entry: ConnectableEntry;
  connection: PublicConnection;
}) {
  const rows: [string, string][] = [];
  if (isCustomMcpId(entry.id)) {
    if (connection.config.url) {
      rows.push(["Server URL", connection.config.url]);
    }
    rows.push(["Header", connection.config.headerName ?? "None"]);
  } else if (connection.config.baseUrl) {
    rows.push(["Base URL", connection.config.baseUrl]);
  }
  if (rows.length === 0) {
    return null;
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 truncate" title={value}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function DisconnectButton({
  entry,
  onDisconnected,
  beginRequest,
  disabled,
}: {
  entry: ConnectableEntry;
  /** Called with the disconnected entry's row key. */
  onDisconnected: (key: string) => void;
  beginRequest: BeginRequest;
  /** Another request of the dialog runs. */
  disabled: boolean;
}) {
  const { mutate } = useConnections();
  const [open, setOpen] = useState(false);
  const track = useRequestTracker(beginRequest);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const custom = isCustomMcpId(entry.id);

  const disconnect = async () => {
    if (pending) {
      return;
    }
    setPending(true);
    const endRequest = track();
    setError(null);
    await runSettled(
      async () => {
        await deleteConnection(entry.kind, entry.id);
        toast.success(
          custom ? `Removed ${entry.name}` : `Disconnected ${entry.name}`,
        );
        setOpen(false);
        mutate();
        onDisconnected(rowKey(entry));
      },
      (caught) => {
        setError(readableError(caught, "Failed to delete the connection"));
      },
      () => {
        setPending(false);
        endRequest();
      },
    );
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) {
          setOpen(next);
          setError(null);
        }
      }}
    >
      <Button
        type="button"
        variant="destructive"
        aria-label={`Disconnect ${entry.name}`}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Disconnect
      </Button>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect {entry.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {custom
              ? "The custom MCP server and its stored credential are removed. This cannot be undone."
              : "The stored credential is deleted. This cannot be undone; you can connect again later."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <FormErrorAlert message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            aria-busy={pending || undefined}
            onClick={disconnect}
          >
            {pending && <Spinner data-icon="inline-start" />}
            Disconnect
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * "Manage <name>": status, non-secret settings, "Replace credential" and
 * "Disconnect" (with confirmation). An unreadable credential is explained and
 * the replace form gets the focus.
 */
export function ManageDialog({
  entry,
  connection,
  open,
  onOpenChange,
  onDone,
}: {
  entry: ConnectableEntry | null;
  connection: PublicConnection | undefined;
  open: boolean;
  /** User closes (Escape, overlay, Cancel); ignored while a request runs. */
  onOpenChange: (open: boolean) => void;
  /** A save or disconnect finished for the entry with this row key. */
  onDone: (key: string) => void;
}) {
  const dialog = useGuardedDialog(onOpenChange);
  const replaceHeadingId = useId();
  return (
    <Dialog
      open={open && entry !== null && connection !== undefined}
      onOpenChange={dialog.onOpenChange}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={(event) => restoreRowFocus(event, entry)}
      >
        {entry && connection && (
          <>
            <DialogHeader className="flex-row items-center gap-3">
              <PluginLogo entry={entry} />
              <div className="grid min-w-0 gap-1">
                <DialogTitle className="truncate">
                  Manage {entry.name}
                </DialogTitle>
                <DialogDescription asChild>
                  <div>
                    <StatusBadge status={connection.status} />
                  </div>
                </DialogDescription>
              </div>
            </DialogHeader>
            {connection.status === "unreadable" && (
              <Alert variant="destructive">
                <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
                <AlertDescription>{UNREADABLE_EXPLANATION}</AlertDescription>
              </Alert>
            )}
            <ConfigSummary entry={entry} connection={connection} />
            <section aria-labelledby={replaceHeadingId} className="grid gap-3">
              <h3 id={replaceHeadingId} className="font-medium text-xs">
                Replace credential
              </h3>
              <CredentialForm
                locked={dialog.busy}
                key={rowKey(entry)}
                entry={entry}
                initialBaseUrl={
                  isCustomMcpId(entry.id)
                    ? ""
                    : (connection.config.baseUrl ?? "")
                }
                submitLabel="Save"
                successMessage={`Updated ${entry.name}`}
                autoFocus={connection.status === "unreadable"}
                onSaved={onDone}
                onCancel={() => dialog.onOpenChange(false)}
                beginRequest={dialog.beginRequest}
              />
            </section>
            <Separator />
            <div className="flex items-center justify-between gap-3">
              <p className="text-muted-foreground text-xs">
                {isCustomMcpId(entry.id)
                  ? "Remove this custom server."
                  : "Remove the stored credential."}
              </p>
              <DisconnectButton
                disabled={dialog.busy}
                entry={entry}
                onDisconnected={onDone}
                beginRequest={dialog.beginRequest}
              />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
