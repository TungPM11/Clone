import { describe, expect, it, vi } from "vitest";
import { runSettled } from "../lib/run-settled";

describe("runSettled", () => {
  it("settles after a successful request without calling onError", async () => {
    const calls: string[] = [];
    await runSettled(
      async () => {
        calls.push("work");
      },
      () => calls.push("error"),
      () => calls.push("settled"),
    );
    expect(calls).toEqual(["work", "settled"]);
  });

  it("passes the rejection to onError, then settles", async () => {
    const failure = new Error("boom");
    const onError = vi.fn();
    const onSettled = vi.fn();
    await runSettled(
      async () => {
        throw failure;
      },
      onError,
      onSettled,
    );
    expect(onError).toHaveBeenCalledWith(failure);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onError.mock.invocationCallOrder[0]).toBeLessThan(
      onSettled.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("still settles when onError throws, and rethrows that error", async () => {
    const onSettled = vi.fn();
    await expect(
      runSettled(
        async () => {
          throw new Error("first");
        },
        () => {
          throw new Error("second");
        },
        onSettled,
      ),
    ).rejects.toThrow("second");
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("starts the work synchronously", async () => {
    let started = false;
    const settled = runSettled(
      async () => {
        started = true;
      },
      () => {},
      () => {},
    );
    expect(started).toBe(true);
    await settled;
  });
});
