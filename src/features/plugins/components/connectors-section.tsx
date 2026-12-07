"use client";

import { AlertCircleIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type FormEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { FieldGroup } from "@/components/ui/field";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { useConnections } from "../hooks/use-connections";
import {
  type BeginRequest,
  useGuardedDialog,
  useRequestTracker,
} from "../hooks/use-guarded-dialog";
import {
  type ConnectorStatus,
  connectorHint,
  connectorState,
  isConnectorProvider,
  validateConnectorToken,
} from "../lib/connectors";
import { closeIfCurrent } from "../lib/dialog-guard";
import { deleteConnector, putConnector } from "../lib/plugins-api";
import { runSettled } from "../lib/run-settled";
import type { CatalogEntry, ConnectorProvider } from "../lib/types";
import { ConfirmActionButton } from "./confirm-action";
import {
  FormErrorAlert,
  readableError,
  SecretField,
} from "./connection-fields";
import { UNREADABLE_EXPLANATION } from "./manage-dialog";
import { PluginLogo } from "./plugin-logo";
import { PluginRowList, PluginSection } from "./plugin-section";

type ConnectorEntry = CatalogEntry & { id: ConnectorProvider };

function focusConnectorRow(provider: string): boolean {
  const button = document.querySelector<HTMLButtonElement>(
    `[data-connector="${CSS.escape(provider)}"] [data-row-action]`,
  );
  if (button && !button.closest("[hidden]")) {
    button.focus();
    return true;
  }
  return false;
}

/** Linked-state line: the login is GitHub/Figma user data, rendered as text. */
function linkedText(entry: ConnectorEntry, status: ConnectorStatus): string {
  if (status.state === "connected") {
    return status.login
      ? `Your ${entry.name} account ${status.login} is linked.`
      : `Your ${entry.name} account is linked.`;
  }
  if (status.state === "unreadable") {
    return "The stored token can no longer be read. Enter it again.";
  }
  return entry.description;
}

/**
 * The write-only token form: validated by the server against the service's
 * API, stored encrypted, never shown again. The token lives only in this
 * component's state and is cleared after saving.
 */
function TokenForm({
  entry,
  submitLabel,
  autoFocus,
  onSaved,
  onCancel,
  beginRequest,
  locked,
}: {
  entry: ConnectorEntry;
  submitLabel: string;
  autoFocus?: boolean;
  onSaved: (provider: string) => void;
  onCancel: () => void;
  beginRequest: BeginRequest;
  /** Another request of the dialog runs (e.g. Unlink): no save may start. */
  locked: boolean;
}) {
  const { mutate } = useConnections();
  const tokenRef = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState("");
  const track = useRequestTracker(beginRequest);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const tokenError = validateConnectorToken(token);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (tokenError || submitting) {
      return;
    }
    setSubmitting(true);
    const endRequest = track();
    setServerError(null);
    await runSettled(
      async () => {
        await putConnector(entry.id, token.trim());
        setToken("");
        toast.success(`Linked ${entry.name}`);
        mutate();
        onSaved(entry.id);
      },
      (error) => {
        // "GitHub rejected that token" (400) / "Could not reach GitHub" (502).
        setServerError(readableError(error, "Failed to link the account"));
        requestAnimationFrame(() => tokenRef.current?.focus());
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
          label="Personal access token"
          name="plugin-connector-token"
          value={token}
          onChange={setToken}
          error={tokenError}
          readOnly={submitting}
          autoFocus={autoFocus}
          inputRef={tokenRef}
          placeholder="Paste a token"
          description={connectorHint(entry.name)}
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
          disabled={tokenError !== null || submitting || locked}
          aria-busy={submitting || undefined}
        >
          {submitting && <Spinner data-icon="inline-start" />}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ConnectorDialog({
  entry,
  status,
  open,
  onOpenChange,
  onDone,
}: {
  entry: ConnectorEntry | null;
  status: ConnectorStatus;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (provider: string) => void;
}) {
  const { mutate } = useConnections();
  const dialog = useGuardedDialog(onOpenChange);
  const linked = status.state !== "none";

  return (
    <Dialog open={open && entry !== null} onOpenChange={dialog.onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (entry && focusConnectorRow(entry.id)) {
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
                  {linked ? `Manage ${entry.name}` : `Connect ${entry.name}`}
                </DialogTitle>
                <DialogDescription className="line-clamp-2 break-words">
                  {linkedText(entry, status)}
                </DialogDescription>
              </div>
            </DialogHeader>
            {status.state === "unreadable" && (
              <Alert variant="destructive">
                <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
                <AlertDescription>{UNREADABLE_EXPLANATION}</AlertDescription>
              </Alert>
            )}
            {linked && <h3 className="font-medium text-xs">Replace token</h3>}
            <TokenForm
              locked={dialog.busy}
              key={entry.id}
              entry={entry}
              submitLabel="Save"
              autoFocus={!linked || status.state === "unreadable"}
              onSaved={onDone}
              onCancel={() => dialog.onOpenChange(false)}
              beginRequest={dialog.beginRequest}
            />
            {linked && (
              <>
                <Separator />
                <div className="flex items-center justify-between gap-3">
                  <p className="text-muted-foreground text-xs">
                    Remove the stored token.
                  </p>
                  <ConfirmActionButton
                    label="Unlink"
                    ariaLabel={`Unlink ${entry.name}`}
                    title={`Unlink ${entry.name}?`}
                    description="The stored token is deleted. You can link the account again later."
                    fallbackError="Failed to unlink the account"
                    disabled={dialog.busy}
                    beginRequest={dialog.beginRequest}
                    action={async () => {
                      await deleteConnector(entry.id);
                      toast.success(`Unlinked ${entry.name}`);
                      await mutate();
                    }}
                    onDone={() => onDone(entry.id)}
                  />
                </div>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConnectorRow({
  entry,
  status,
  connectDisabled,
  onOpen,
}: {
  entry: ConnectorEntry;
  status: ConnectorStatus;
  connectDisabled: boolean;
  onOpen: (entry: ConnectorEntry) => void;
}) {
  const text = linkedText(entry, status);
  return (
    <Item
      role="listitem"
      className="rounded-none px-4 py-3"
      data-connector={entry.id}
      data-connection-state={status.state}
    >
      <ItemMedia>
        <PluginLogo entry={entry} />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="block w-full max-w-full truncate text-sm">
          {entry.name}
        </ItemTitle>
        <ItemDescription className="line-clamp-none truncate" title={text}>
          {text}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        {status.state === "connected" && (
          <Badge variant="secondary">
            <HugeiconsIcon
              icon={Tick02Icon}
              strokeWidth={2}
              data-icon="inline-start"
            />
            Connected
          </Badge>
        )}
        {status.state === "none" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-row-action=""
            aria-label={`Connect ${entry.name}`}
            disabled={connectDisabled}
            onClick={() => onOpen(entry)}
          >
            Connect
          </Button>
        ) : status.state === "unreadable" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-row-action=""
            className="text-destructive"
            aria-label={`Re-enter token for ${entry.name}`}
            onClick={() => onOpen(entry)}
          >
            <HugeiconsIcon
              icon={AlertCircleIcon}
              strokeWidth={2}
              data-icon="inline-start"
            />
            Re-enter token
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-row-action=""
            aria-label={`Manage ${entry.name}`}
            onClick={() => onOpen(entry)}
          >
            Manage
          </Button>
        )}
      </ItemActions>
    </Item>
  );
}

interface Target {
  key: string | null;
  open: boolean;
}

/** GitHub and Figma: link an account with a personal access token. */
export function ConnectorsSection({
  entries,
  hidden,
}: {
  entries: readonly CatalogEntry[];
  hidden?: boolean;
}) {
  const { connections, loaded } = useConnections();
  const [target, setTarget] = useState<Target>({ key: null, open: false });
  const connectors = entries.filter((e): e is ConnectorEntry =>
    isConnectorProvider(e.id),
  );
  const current = connectors.find((e) => e.id === target.key) ?? null;

  return (
    <PluginSection id="plugins-connector" title="Connectors" hidden={hidden}>
      <PluginRowList data-catalog-kind="connector">
        {connectors.map((entry) => (
          <ConnectorRow
            key={entry.id}
            entry={entry}
            status={connectorState(connections, entry.id)}
            connectDisabled={!loaded}
            onOpen={(e) => setTarget({ key: e.id, open: true })}
          />
        ))}
      </PluginRowList>
      <ConnectorDialog
        entry={current}
        status={
          current ? connectorState(connections, current.id) : { state: "none" }
        }
        open={target.open}
        onOpenChange={(open) =>
          setTarget((t) =>
            open ? { ...t, open } : closeIfCurrent(t, undefined),
          )
        }
        onDone={(provider) => setTarget((t) => closeIfCurrent(t, provider))}
      />
    </PluginSection>
  );
}
