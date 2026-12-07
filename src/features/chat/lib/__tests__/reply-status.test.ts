import { describe, expect, it } from "vitest";
import { isEmptyReply, replyMarker } from "../reply-status";

const assistant = (
  finishReason: unknown,
  parts: { type: string; text?: string }[] = [],
) => ({
  role: "assistant" as const,
  metadata: { finishReason },
  parts,
});

describe("replyMarker", () => {
  it("marks stopped and failed assistant replies (finishReason other / error)", () => {
    expect(replyMarker(assistant("other"))).toBe("Stopped");
    expect(replyMarker(assistant("error"))).toBe("Failed");
  });

  it("does not mark finished, streaming or user messages", () => {
    expect(replyMarker(assistant("stop"))).toBe(null);
    expect(replyMarker(assistant(null))).toBe(null);
    expect(replyMarker({ ...assistant("error"), role: "user" })).toBe(null);
    expect(replyMarker({ role: "assistant", parts: [] })).toBe(null);
  });
});

describe("isEmptyReply", () => {
  it("is true for an assistant reply with no text and no other parts", () => {
    expect(isEmptyReply(assistant("other"))).toBe(true);
    expect(
      isEmptyReply(assistant("other", [{ type: "text", text: "  " }])),
    ).toBe(true);
  });

  it("is false when there is text or a file part", () => {
    expect(
      isEmptyReply(assistant("stop", [{ type: "text", text: "Hi" }])),
    ).toBe(false);
    expect(
      isEmptyReply(assistant("error", [{ type: "data-v0-file-edit" }])),
    ).toBe(false);
  });
});
