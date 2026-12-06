import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/server/db/connection";
import { createChat, insertMessage } from "@/server/db/queries/hpt-store";
import { hpt_messages } from "@/server/db/schema";
import { createTestUser, resetDb } from "@/test/db";
import { acquireGeneration } from "../generation-registry";
import {
  resetStaleMessageSweepForTests,
  sweepStaleMessages,
  sweepStaleMessagesOnce,
} from "../stale-messages";

let userId: string;

beforeEach(async () => {
  await resetDb();
  userId = await createTestUser();
  resetStaleMessageSweepForTests();
});

async function assistant(
  chatId: string,
  status: "streaming" | "done" | "error",
) {
  return insertMessage({
    chatId,
    role: "assistant",
    content: "partial",
    parts: [{ type: "text", text: "partial" }],
    status,
  });
}

async function statusOf(id: string) {
  const [row] = await getDb()
    .select({ status: hpt_messages.status })
    .from(hpt_messages)
    .where(eq(hpt_messages.id, id));
  return row?.status;
}

describe("sweepStaleMessages", () => {
  it("marks streaming replies without a running generation as stopped", async () => {
    const orphanChat = await createChat(userId);
    const orphan = await assistant(orphanChat.id, "streaming");
    const done = await assistant(orphanChat.id, "done");

    expect(await sweepStaleMessages()).toBe(1);
    expect(await statusOf(orphan.id)).toBe("stopped");
    expect(await statusOf(done.id)).toBe("done");
  });

  it("leaves the streaming reply of a running generation alone", async () => {
    const liveChat = await createChat(userId);
    const handle = acquireGeneration(liveChat.id);
    try {
      const live = await assistant(liveChat.id, "streaming");
      expect(await sweepStaleMessages()).toBe(0);
      expect(await statusOf(live.id)).toBe("streaming");
    } finally {
      handle.release();
    }
  });

  it("the once-guard sweeps a single time per process and never throws", async () => {
    const chat = await createChat(userId);
    const first = await assistant(chat.id, "streaming");
    await sweepStaleMessagesOnce();
    expect(await statusOf(first.id)).toBe("stopped");

    const second = await assistant(chat.id, "streaming");
    await sweepStaleMessagesOnce();
    expect(await statusOf(second.id)).toBe("streaming");
  });

  it("the once-guard logs a database failure instead of throwing", async () => {
    const errors = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    await expect(
      sweepStaleMessagesOnce(async () => {
        throw new Error("db down");
      }),
    ).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
