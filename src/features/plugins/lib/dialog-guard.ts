/**
 * Dialog race guards. A dialog stays open while its request is in flight
 * (Escape, overlay click and the close button are ignored), and a request
 * that finishes for one target never closes the dialog of another.
 */

export function shouldIgnoreClose(submitting: boolean): boolean {
  return submitting;
}

/** Wraps a dialog's `onOpenChange` so user closes wait for the request. */
export function guardOpenChange(
  submitting: boolean,
  onOpenChange: (open: boolean) => void,
): (open: boolean) => void {
  return (open) => {
    if (!open && shouldIgnoreClose(submitting)) {
      return;
    }
    onOpenChange(open);
  };
}

/**
 * Closes the dialog only when `key` names the target it shows (a finished
 * request); without a key (a user action) it always closes. Returns the
 * same object when nothing changes.
 */
export function closeIfCurrent<T extends { key: string | null; open: boolean }>(
  target: T,
  key: string | undefined,
): T {
  if (!target.open || target.key === null) {
    return target;
  }
  if (key !== undefined && key !== target.key) {
    return target;
  }
  return { ...target, open: false };
}
