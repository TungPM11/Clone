import type { Message } from "@v0-sdk/react";
import { describe, expect, it } from "vitest";
import {
  mayBeGenerating,
  NEW_CHAT_RESUME_WINDOW_MS,
  RESUME_WINDOW_MS,
} from "../resume-policy";

const NOW = new Date("2026-12-06T12:00:00Z").getTime();
const ago = (ms: number) => new Date(NOW - ms);

const message = (
  role: Message["role"],
  finishReason: Message["finishReason"],
  createdAt: Date,
): Message => ({ role, finishReason, createdAt }) as Message;

describe("mayBeGenerating", () => {
  it("resumes a just-created chat even when its history looks empty", () => {
    expect(mayBeGenerating([], { chatCreatedAt: ago(5_000), now: NOW })).toBe(
      true,
    );
  });

  it("does not resume an old chat with no messages", () => {
    expect(
      mayBeGenerating([], {
        chatCreatedAt: ago(NEW_CHAT_RESUME_WINDOW_MS + 1),
        now: NOW,
      }),
    ).toBe(false);
    expect(mayBeGenerating([], { now: NOW })).toBe(false);
  });

  it("resumes when the newest message is an unfinished assistant message", () => {
    const history = [
      message("assistant", null, ago(RESUME_WINDOW_MS * 2)),
      message("user", "stop", ago(RESUME_WINDOW_MS * 2)),
    ];
    expect(mayBeGenerating(history, { now: NOW })).toBe(true);
  });

  it("does not resume when the newest assistant message has finished", () => {
    const history = [message("assistant", "stop", ago(1_000))];
    expect(
      mayBeGenerating(history, { chatCreatedAt: ago(2_000), now: NOW }),
    ).toBe(false);
  });

  it("resumes when the newest message is a recent user message", () => {
    expect(
      mayBeGenerating([message("user", "stop", ago(60_000))], { now: NOW }),
    ).toBe(true);
    expect(
      mayBeGenerating([message("user", "stop", ago(RESUME_WINDOW_MS + 1))], {
        now: NOW,
      }),
    ).toBe(false);
  });

  it("accepts ISO strings for dates", () => {
    expect(
      mayBeGenerating([], {
        chatCreatedAt: ago(1_000).toISOString(),
        now: NOW,
      }),
    ).toBe(true);
  });
});
