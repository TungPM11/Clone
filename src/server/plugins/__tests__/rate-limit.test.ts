import { afterEach, describe, expect, it } from "vitest";
import { HttpError } from "@/server/http/errors";
import {
  assertWithinPluginWriteLimit,
  PLUGIN_WRITE_LIMIT,
  resetPluginWriteLimitForTests,
} from "@/server/plugins/rate-limit";

afterEach(() => resetPluginWriteLimitForTests());

describe("plugin write rate limit", () => {
  it("allows 60 writes per user per minute and rejects the 61st with 429", () => {
    expect(PLUGIN_WRITE_LIMIT).toBe(60);
    const now = 1_000_000;
    for (let i = 0; i < 60; i += 1) {
      assertWithinPluginWriteLimit("u1", now + i);
    }
    let caught: unknown;
    try {
      assertWithinPluginWriteLimit("u1", now + 60);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as HttpError).status).toBe(429);
    // Other users are not affected.
    assertWithinPluginWriteLimit("u2", now + 60);
  });

  it("the window slides: old writes expire after 60 s", () => {
    const now = 5_000_000;
    for (let i = 0; i < 60; i += 1) {
      assertWithinPluginWriteLimit("u1", now);
    }
    expect(() => assertWithinPluginWriteLimit("u1", now + 59_999)).toThrow();
    expect(() =>
      assertWithinPluginWriteLimit("u1", now + 60_000),
    ).not.toThrow();
  });

  it("rejected attempts do not extend the window", () => {
    const now = 9_000_000;
    for (let i = 0; i < 60; i += 1) {
      assertWithinPluginWriteLimit("u1", now);
    }
    for (let i = 1; i < 10; i += 1) {
      expect(() =>
        assertWithinPluginWriteLimit("u1", now + i * 1000),
      ).toThrow();
    }
    expect(() =>
      assertWithinPluginWriteLimit("u1", now + 60_000),
    ).not.toThrow();
  });
});
