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

export interface InFlightCounter {
  /** Starts a request; the returned `end` is idempotent. */
  begin(): () => void;
  busy(): boolean;
  count(): number;
}

/**
 * Counts a dialog's in-flight requests (several forms may share a dialog):
 * busy until every started request has ended. Ending twice, e.g. from a
 * `finally` and an unmount cleanup, counts once.
 */
export function createInFlightCounter(): InFlightCounter {
  let count = 0;
  return {
    begin() {
      count += 1;
      let ended = false;
      return () => {
        if (!ended) {
          ended = true;
          count = Math.max(0, count - 1);
        }
      };
    },
    busy: () => count > 0,
    count: () => count,
  };
}

/** A finished request applies only if its target is still the current one. */
export function isStillCurrent(
  current: string | null,
  target: string,
): boolean {
  return current === target;
}

/** The open editor after `target` finished saving: closed only if it is still `target`. */
export function finishEditing(
  current: string | null,
  target: string,
): string | null {
  return isStillCurrent(current, target) ? null : current;
}
