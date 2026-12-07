import { describe, expect, it, vi } from "vitest";
import {
  closeIfCurrent,
  createInFlightCounter,
  finishEditing,
  guardOpenChange,
  isStillCurrent,
  shouldIgnoreClose,
} from "../lib/dialog-guard";

describe("shouldIgnoreClose", () => {
  it("ignores a close only while a request is in flight", () => {
    expect(shouldIgnoreClose(true)).toBe(true);
    expect(shouldIgnoreClose(false)).toBe(false);
  });
});

describe("guardOpenChange", () => {
  it("drops close requests while submitting", () => {
    const onOpenChange = vi.fn();
    guardOpenChange(true, onOpenChange)(false);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("passes close requests when idle and opens always", () => {
    const onOpenChange = vi.fn();
    guardOpenChange(false, onOpenChange)(false);
    guardOpenChange(true, onOpenChange)(true);
    expect(onOpenChange.mock.calls).toEqual([[false], [true]]);
  });
});

describe("closeIfCurrent", () => {
  const open = { key: "integration:slack", open: true };

  it("closes when the request belongs to the shown target", () => {
    expect(closeIfCurrent(open, "integration:slack")).toEqual({
      key: "integration:slack",
      open: false,
    });
  });

  it("keeps a different target's dialog open (stale result)", () => {
    expect(closeIfCurrent(open, "integration:github")).toBe(open);
  });

  it("closes without a key (user action)", () => {
    expect(closeIfCurrent(open, undefined)).toEqual({ ...open, open: false });
  });

  it("is a no-op on a closed or empty target", () => {
    const closed = { key: "integration:slack", open: false };
    expect(closeIfCurrent(closed, "integration:slack")).toBe(closed);
    const empty = { key: null, open: false };
    expect(closeIfCurrent(empty, "integration:slack")).toBe(empty);
  });
});

describe("createInFlightCounter", () => {
  it("stays busy until every overlapping request ended", () => {
    const counter = createInFlightCounter();
    expect(counter.busy()).toBe(false);
    const endA = counter.begin();
    const endB = counter.begin();
    expect(counter.busy()).toBe(true);
    endA();
    expect(counter.busy()).toBe(true);
    endB();
    expect(counter.busy()).toBe(false);
  });

  it("ignores a second end of the same request (no underflow)", () => {
    const counter = createInFlightCounter();
    const endA = counter.begin();
    const endB = counter.begin();
    endA();
    endA();
    expect(counter.busy()).toBe(true);
    endB();
    endB();
    expect(counter.busy()).toBe(false);
    expect(counter.count()).toBe(0);
    const endC = counter.begin();
    expect(counter.count()).toBe(1);
    endC();
    expect(counter.count()).toBe(0);
  });
});

describe("isStillCurrent", () => {
  it("applies a completion only to the target it was started for", () => {
    // Replace A started, then the user switched the open editor to B.
    expect(isStillCurrent("B", "A")).toBe(false);
    expect(isStillCurrent("A", "A")).toBe(true);
    expect(isStillCurrent(null, "A")).toBe(false);
  });

  it("finishEditing closes only the editor that is still the target", () => {
    expect(finishEditing("A", "A")).toBeNull();
    expect(finishEditing("B", "A")).toBe("B");
    expect(finishEditing(null, "A")).toBeNull();
  });
});
