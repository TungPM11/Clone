import { describe, expect, it } from "vitest";
import { abortChatGeneration, acquireGeneration } from "../generation-registry";

describe("abortChatGeneration", () => {
  it("aborts the running generation of the chat", () => {
    const handle = acquireGeneration("chat-abort-1");
    expect(abortChatGeneration("chat-abort-1")).toBe(true);
    expect(handle.signal.aborted).toBe(true);
    expect(abortChatGeneration("chat-abort-1")).toBe(false);
    handle.release();
  });

  it("returns false when nothing is running", () => {
    expect(abortChatGeneration("chat-abort-none")).toBe(false);
  });
});
