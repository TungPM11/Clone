"use client";

import { useState } from "react";
import { guardOpenChange } from "../lib/dialog-guard";

/**
 * A dialog's busy flag and an `onOpenChange` that ignores Escape, overlay
 * clicks and the close button while a request is in flight. Forms report
 * their requests through `setBusy`; a finished request closes the dialog
 * through the unguarded handler.
 */
export function useGuardedDialog(onOpenChange: (open: boolean) => void) {
  const [busy, setBusy] = useState(false);
  return {
    busy,
    setBusy,
    onOpenChange: guardOpenChange(busy, onOpenChange),
  };
}
