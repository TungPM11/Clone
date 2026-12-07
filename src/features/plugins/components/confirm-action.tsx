"use client";

import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  type BeginRequest,
  useRequestTracker,
} from "../hooks/use-guarded-dialog";
import { runSettled } from "../lib/run-settled";
import { FormErrorAlert, readableError } from "./connection-fields";

/**
 * A destructive button with an AlertDialog confirmation ("Delete",
 * "Unlink"). The confirmation stays open while the request runs (Escape and
 * Cancel are ignored) and shows the server's readable error on failure.
 */
export function ConfirmActionButton({
  label,
  ariaLabel,
  title,
  description,
  confirmLabel = label,
  fallbackError,
  size = "default",
  action,
  onDone,
  disabled,
  beginRequest,
}: {
  label: string;
  ariaLabel: string;
  title: string;
  description: string;
  confirmLabel?: string;
  fallbackError: string;
  size?: "default" | "sm";
  /** Throws on failure. */
  action: () => Promise<void>;
  onDone?: () => void;
  /** Another request of the dialog runs. */
  disabled?: boolean;
  beginRequest?: BeginRequest;
}) {
  const [open, setOpen] = useState(false);
  const track = useRequestTracker(beginRequest);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (pending) {
      return;
    }
    setPending(true);
    const endRequest = track();
    setError(null);
    await runSettled(
      async () => {
        await action();
        setOpen(false);
        onDone?.();
      },
      (caught) => {
        setError(readableError(caught, fallbackError));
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
        size={size}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormErrorAlert message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            aria-busy={pending || undefined}
            onClick={confirm}
          >
            {pending && <Spinner data-icon="inline-start" />}
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
