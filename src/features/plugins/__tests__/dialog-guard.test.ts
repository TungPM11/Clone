import { describe, expect, it, vi } from "vitest";
import {
  closeIfCurrent,
  guardOpenChange,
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
