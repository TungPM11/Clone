import "server-only";

import {
  and,
  count,
  desc,
  eq,
  gte,
  lt,
  max,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { Chat, Files, Message } from "v0";
import { getDb } from "../connection";
import {
  type HptChat,
  type HptMessage,
  type HptMessageRole,
  type HptMessageStatus,
  hpt_chats,
  hpt_files,
  hpt_messages,
} from "../schema";

export type ChatRow = HptChat;

export interface FileInput {
  path: string;
  content: string;
}

export interface InsertMessageInput {
  chatId: string;
  role: HptMessageRole;
  content: string;
  parts: unknown[];
  status: HptMessageStatus;
}

export interface MessagePatch {
  content?: string;
  parts?: unknown[];
  status?: HptMessageStatus;
}

const FINISH_REASONS: Record<HptMessageStatus, Message["finishReason"]> = {
  streaming: null,
  done: "stop",
  error: "error",
  stopped: "other",
};

const ZERO_TOKENS = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 0,
};

export function toChat(row: HptChat): Chat {
  return {
    id: row.id,
    ...(row.title ? { title: row.title } : {}),
    privacy: "private",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    authorId: row.user_id,
    metadata: row.project_id ? { projectId: row.project_id } : {},
    writePermission: true,
  };
}

function toMessage(row: HptMessage): Message {
  return {
    id: row.id,
    chatId: row.chat_id,
    role: row.role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    content: row.content,
    parts: row.parts as Message["parts"],
    finishReason: FINISH_REASONS[row.status],
    restorable: false,
    authorId: null,
    usage: {
      model: null,
      tokens: ZERO_TOKENS,
      creditsCost: ZERO_TOKENS,
    },
  };
}

export async function createChat(
  userId: string,
  title?: string,
  projectId?: string,
): Promise<Chat> {
  const [row] = await getDb()
    .insert(hpt_chats)
    .values({
      user_id: userId,
      title: title ?? null,
      project_id: projectId ?? null,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to create chat");
  }
  return toChat(row);
}

export async function getChat(chatId: string): Promise<ChatRow | null> {
  const [row] = await getDb()
    .select()
    .from(hpt_chats)
    .where(eq(hpt_chats.id, chatId));
  return row ?? null;
}

export async function listChatsByUser(userId: string): Promise<Chat[]> {
  const rows = await getDb()
    .select()
    .from(hpt_chats)
    .where(eq(hpt_chats.user_id, userId))
    .orderBy(desc(hpt_chats.updated_at), desc(hpt_chats.created_at));
  return rows.map(toChat);
}

export async function renameChat(chatId: string, title: string): Promise<void> {
  await getDb()
    .update(hpt_chats)
    .set({ title, updated_at: new Date() })
    .where(eq(hpt_chats.id, chatId));
}

export async function deleteChat(chatId: string): Promise<void> {
  await getDb().delete(hpt_chats).where(eq(hpt_chats.id, chatId));
}

export async function countChatsCreatedSince(
  userId: string,
  since: Date,
): Promise<number> {
  const [stats] = await getDb()
    .select({ count: count(hpt_chats.id) })
    .from(hpt_chats)
    .where(
      and(eq(hpt_chats.user_id, userId), gte(hpt_chats.created_at, since)),
    );
  return stats?.count ?? 0;
}

export async function insertMessage(
  input: InsertMessageInput,
): Promise<Message> {
  const db = getDb();
  const [latest] = await db
    .select({ at: max(hpt_messages.created_at) })
    .from(hpt_messages)
    .where(eq(hpt_messages.chat_id, input.chatId));

  // Timestamps are strictly increasing within a chat so that ordering by
  // created_at is the insertion order even for back-to-back inserts.
  let createdAt = new Date();
  if (latest?.at && latest.at.getTime() >= createdAt.getTime()) {
    createdAt = new Date(latest.at.getTime() + 1);
  }

  const [row] = await db
    .insert(hpt_messages)
    .values({
      chat_id: input.chatId,
      role: input.role,
      content: input.content,
      parts: input.parts,
      status: input.status,
      created_at: createdAt,
      updated_at: createdAt,
    })
    .returning();
  if (!row) {
    throw new Error("Failed to insert message");
  }
  await db
    .update(hpt_chats)
    .set({ updated_at: createdAt })
    .where(eq(hpt_chats.id, input.chatId));
  return toMessage(row);
}

export async function updateMessage(
  id: string,
  patch: MessagePatch,
): Promise<void> {
  await getDb()
    .update(hpt_messages)
    .set({
      ...(patch.content !== undefined && { content: patch.content }),
      ...(patch.parts !== undefined && { parts: patch.parts }),
      ...(patch.status !== undefined && { status: patch.status }),
      updated_at: new Date(),
    })
    .where(eq(hpt_messages.id, id));
}

/** Assistant replies still marked `streaming` (in any chat). */
export async function listStreamingReplies(): Promise<
  { id: string; chatId: string }[]
> {
  return getDb()
    .select({ id: hpt_messages.id, chatId: hpt_messages.chat_id })
    .from(hpt_messages)
    .where(
      and(
        eq(hpt_messages.role, "assistant"),
        eq(hpt_messages.status, "streaming"),
      ),
    );
}

/** Marks the reply `stopped` if it is still `streaming`; true if it changed. */
export async function stopStreamingReply(id: string): Promise<boolean> {
  const rows = await getDb()
    .update(hpt_messages)
    .set({ status: "stopped", updated_at: new Date() })
    .where(and(eq(hpt_messages.id, id), eq(hpt_messages.status, "streaming")))
    .returning({ id: hpt_messages.id });
  return rows.length > 0;
}

// Cursor = base64url("<created_at epoch ms>|<message id>") of the oldest message
// in the page just returned. created_at has millisecond precision (see schema).
function encodeCursor(row: HptMessage): string {
  return Buffer.from(`${row.created_at.getTime()}|${row.id}`).toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  const [ms, id] = Buffer.from(cursor, "base64url").toString().split("|");
  const at = new Date(Number(ms));
  if (!id || Number.isNaN(at.getTime())) {
    throw new Error("Invalid cursor");
  }
  return { at, id };
}

/**
 * Pages are newest first (MessageListResponse contract, consumed by
 * prependV0UIMessageHistory). The cursor points at the next-older page and is
 * null when there is nothing older.
 */
export async function listMessages(
  chatId: string,
  { limit, cursor }: { limit: number; cursor?: string | null },
): Promise<{ messages: Message[]; cursor: string | null }> {
  const after = cursor ? decodeCursor(cursor) : null;
  const rows = await getDb()
    .select()
    .from(hpt_messages)
    .where(
      and(
        eq(hpt_messages.chat_id, chatId),
        after
          ? or(
              lt(hpt_messages.created_at, after.at),
              and(
                eq(hpt_messages.created_at, after.at),
                lt(hpt_messages.id, after.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(hpt_messages.created_at), desc(hpt_messages.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const oldest = page.at(-1);
  return {
    messages: page.map(toMessage),
    cursor: rows.length > limit && oldest ? encodeCursor(oldest) : null,
  };
}

export async function listFiles(chatId: string): Promise<Files> {
  const rows = await getDb()
    .select()
    .from(hpt_files)
    .where(eq(hpt_files.chat_id, chatId))
    .orderBy(hpt_files.path);
  return {
    files: rows.map((row) => ({
      path: row.path,
      content: row.content,
      encoding: "utf8" as const,
    })),
  };
}

type Executor = Pick<ReturnType<typeof getDb>, "insert">;

async function writeFiles(
  executor: Executor,
  chatId: string,
  files: FileInput[],
): Promise<void> {
  if (files.length === 0) {
    return;
  }
  const now = new Date();
  await executor
    .insert(hpt_files)
    .values(
      files.map((file) => ({
        chat_id: chatId,
        path: file.path,
        content: file.content,
        updated_at: now,
      })),
    )
    .onConflictDoUpdate({
      target: [hpt_files.chat_id, hpt_files.path],
      set: {
        content: sql`excluded.content`,
        updated_at: sql`excluded.updated_at`,
      },
    });
}

export async function upsertFiles(
  chatId: string,
  files: FileInput[],
): Promise<void> {
  await writeFiles(getDb(), chatId, files);
}

export async function replaceFiles(
  chatId: string,
  files: FileInput[],
): Promise<void> {
  await getDb().transaction(async (tx) => {
    const keep = files.map((file) => file.path);
    await tx
      .delete(hpt_files)
      .where(
        and(
          eq(hpt_files.chat_id, chatId),
          keep.length > 0 ? notInArray(hpt_files.path, keep) : undefined,
        ),
      );
    await writeFiles(tx, chatId, files);
  });
}
