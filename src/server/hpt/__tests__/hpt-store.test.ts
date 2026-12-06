import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db/connection";
import {
  countChatsCreatedSince,
  createChat,
  deleteChat,
  getChat,
  insertMessage,
  listChatsByUser,
  listFiles,
  listMessages,
  renameChat,
  replaceFiles,
  updateMessage,
  upsertFiles,
} from "@/server/db/queries/hpt-store";
import { hpt_chats } from "@/server/db/schema";
import { createTestUser, resetDb } from "@/test/db";

let userId: string;

beforeEach(async () => {
  await resetDb();
  userId = await createTestUser();
});

function msg(chatId: string, content: string) {
  return insertMessage({
    chatId,
    role: "user",
    content,
    parts: [{ type: "text", text: content }],
    status: "done",
  });
}

describe("hpt-store", () => {
  it("listChatsByUser returns only that user's chats newest first", async () => {
    const other = await createTestUser();
    const a = await createChat(userId, "a");
    await createChat(other, "other");
    const b = await createChat(userId, "b");
    await getDb()
      .update(hpt_chats)
      .set({ updated_at: new Date(Date.now() + 5000) })
      .where(eq(hpt_chats.id, a.id));

    const chats = await listChatsByUser(userId);

    expect(chats.map((c) => c.id)).toEqual([a.id, b.id]);
    expect(chats[0]?.title).toBe("a");
  });

  it("getChat includes the owner and returns null when missing", async () => {
    const chat = await createChat(userId);
    expect((await getChat(chat.id))?.user_id).toBe(userId);
    expect(await getChat("00000000-0000-0000-0000-000000000000")).toBeNull();
  });

  it("deleteChat cascades messages and files", async () => {
    const chat = await createChat(userId);
    await msg(chat.id, "hi");
    await upsertFiles(chat.id, [{ path: "App.tsx", content: "x" }]);

    await deleteChat(chat.id);

    expect(await getChat(chat.id)).toBeNull();
    expect((await listMessages(chat.id, { limit: 10 })).messages).toEqual([]);
    expect((await listFiles(chat.id)).files).toEqual([]);
  });

  it("listMessages pages with cursor and returns null cursor at the end", async () => {
    const chat = await createChat(userId);
    const ids: string[] = [];
    for (const n of [1, 2, 3, 4, 5]) {
      ids.push((await msg(chat.id, `m${n}`)).id);
      await new Promise((r) => setTimeout(r, 3));
    }

    const first = await listMessages(chat.id, { limit: 2 });
    expect(first.messages.map((m) => m.content)).toEqual(["m5", "m4"]);
    expect(first.cursor).not.toBeNull();

    const second = await listMessages(chat.id, {
      limit: 2,
      cursor: first.cursor,
    });
    expect(second.messages.map((m) => m.content)).toEqual(["m3", "m2"]);
    expect(second.cursor).not.toBeNull();

    const third = await listMessages(chat.id, {
      limit: 2,
      cursor: second.cursor,
    });
    expect(third.messages.map((m) => m.content)).toEqual(["m1"]);
    expect(third.cursor).toBeNull();
  });

  it("listMessages returns null cursor when everything fits in one page", async () => {
    const chat = await createChat(userId);
    await msg(chat.id, "only");
    const page = await listMessages(chat.id, { limit: 1 });
    expect(page.messages).toHaveLength(1);
    expect(page.cursor).toBeNull();
  });

  it("back-to-back inserts keep insertion order across pages", async () => {
    const chat = await createChat(userId);
    for (const n of [1, 2, 3]) {
      await msg(chat.id, `m${n}`);
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof listMessages>> = await listMessages(
        chat.id,
        { limit: 1, cursor },
      );
      seen.push(...page.messages.map((m) => m.content));
      cursor = page.cursor;
    } while (cursor);
    expect(seen).toEqual(["m3", "m2", "m1"]);
  });

  it("maps status to finishReason and updateMessage patches", async () => {
    const chat = await createChat(userId);
    const m = await insertMessage({
      chatId: chat.id,
      role: "assistant",
      content: "",
      parts: [],
      status: "streaming",
    });
    expect(m.finishReason).toBeNull();
    expect(m.role).toBe("assistant");
    expect(m.chatId).toBe(chat.id);

    await updateMessage(m.id, {
      content: "done",
      parts: [{ type: "text", text: "done" }],
      status: "done",
    });
    const [updated] = (await listMessages(chat.id, { limit: 5 })).messages;
    expect(updated?.content).toBe("done");
    expect(updated?.finishReason).toBe("stop");
    expect(updated?.parts).toEqual([{ type: "text", text: "done" }]);
  });

  it("replaceFiles removes files not in the new set", async () => {
    const chat = await createChat(userId);
    await upsertFiles(chat.id, [
      { path: "a.tsx", content: "1" },
      { path: "b.tsx", content: "2" },
    ]);
    await upsertFiles(chat.id, [{ path: "a.tsx", content: "1b" }]);
    expect((await listFiles(chat.id)).files).toEqual([
      { path: "a.tsx", content: "1b", encoding: "utf8" },
      { path: "b.tsx", content: "2", encoding: "utf8" },
    ]);

    await replaceFiles(chat.id, [{ path: "c.tsx", content: "3" }]);

    expect((await listFiles(chat.id)).files).toEqual([
      { path: "c.tsx", content: "3", encoding: "utf8" },
    ]);
  });

  it("renameChat updates the title", async () => {
    const chat = await createChat(userId, "old");
    await renameChat(chat.id, "new");
    expect((await getChat(chat.id))?.title).toBe("new");
  });

  it("countChatsCreatedSince counts only chats after the cutoff", async () => {
    const old = await createChat(userId);
    await getDb()
      .update(hpt_chats)
      .set({ created_at: new Date(Date.now() - 3_600_000) })
      .where(eq(hpt_chats.id, old.id));
    await createChat(userId);
    await createChat(await createTestUser());

    const count = await countChatsCreatedSince(
      userId,
      new Date(Date.now() - 60_000),
    );

    expect(count).toBe(1);
  });
});
