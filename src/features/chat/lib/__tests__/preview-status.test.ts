import { describe, expect, it } from "vitest";
import { failedRebuildLog } from "../preview-status";

describe("failedRebuildLog", () => {
  it("returns the log when a rebuild failed while an earlier build is served", () => {
    expect(
      failedRebuildLog({ status: "failed", version: 2, log: "boom" }),
    ).toBe("boom");
    expect(failedRebuildLog({ status: "failed", version: 1 })).toBe("");
  });

  it("returns null when nothing older is served or the build did not fail", () => {
    // No good build yet: the preview page itself shows the log.
    expect(failedRebuildLog({ status: "failed", version: 0, log: "x" })).toBe(
      null,
    );
    expect(failedRebuildLog({ status: "ready", version: 3, log: "x" })).toBe(
      null,
    );
    expect(failedRebuildLog({ status: "building", version: 3 })).toBe(null);
    expect(failedRebuildLog(undefined)).toBe(null);
  });
});
