"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createInFlightCounter, guardOpenChange } from "../lib/dialog-guard";

/** Starts a tracked request; call the returned function when it settles. */
export type BeginRequest = () => () => void;

/**
 * A dialog's in-flight request counter and an `onOpenChange` that ignores
 * Escape, overlay clicks, the close button and Cancel while ANY request of
 * the dialog runs (several forms may share one dialog). Forms start their
 * requests with `beginRequest` (see `useRequestTracker`); a finished request
 * closes the dialog through the unguarded handler.
 */
export function useGuardedDialog(onOpenChange: (open: boolean) => void) {
  const counter = useRef(createInFlightCounter()).current;
  const [busy, setBusy] = useState(false);
  const beginRequest = useCallback<BeginRequest>(() => {
    const end = counter.begin();
    setBusy(true);
    return () => {
      end();
      setBusy(counter.busy());
    };
  }, [counter]);
  return {
    busy,
    beginRequest,
    onOpenChange: guardOpenChange(busy, onOpenChange),
  };
}

/**
 * A form's side of the counter: `track()` starts a request on the dialog's
 * counter and returns its (idempotent) end. Requests still running when the
 * form unmounts are released, so the dialog never stays busy.
 */
export function useRequestTracker(beginRequest: BeginRequest | undefined) {
  const pending = useRef(new Set<() => void>());
  useEffect(() => {
    const ends = pending.current;
    return () => {
      for (const end of ends) {
        end();
      }
      ends.clear();
    };
  }, []);
  return useCallback(() => {
    const end = beginRequest?.() ?? (() => undefined);
    const ends = pending.current;
    const release = () => {
      ends.delete(release);
      end();
    };
    ends.add(release);
    return release;
  }, [beginRequest]);
}
