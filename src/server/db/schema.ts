import type { InferSelectModel } from "drizzle-orm";
import {
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  email: varchar("email", { length: 64 }).notNull(),
  password: varchar("password", { length: 64 }),
  v0_api_key_encrypted: varchar("v0_api_key_encrypted", { length: 512 }),
  v0_api_key_iv: varchar("v0_api_key_iv", { length: 64 }),
  v0_api_key_updated_at: timestamp("v0_api_key_updated_at"),
  created_at: timestamp("created_at").notNull().defaultNow(),
});

export type User = InferSelectModel<typeof users>;

export type ChatApiVersion = "v1" | "v2";

export const chat_ownerships = pgTable(
  "chat_ownerships",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    v0_chat_id: varchar("v0_chat_id", { length: 255 }).notNull(),
    user_id: uuid("user_id")
      .notNull()
      .references(() => users.id),
    created_at: timestamp("created_at").notNull().defaultNow(),
    api_version: varchar("api_version", { length: 8 })
      .$type<ChatApiVersion>()
      .notNull()
      .default("v1"),
  },
  (table) => [unique().on(table.v0_chat_id)],
);

export type ChatOwnership = InferSelectModel<typeof chat_ownerships>;

export type HptMessageRole = "user" | "assistant";
export type HptMessageStatus = "streaming" | "done" | "error" | "stopped";

export const hpt_chats = pgTable("hpt_chats", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  user_id: uuid("user_id")
    .notNull()
    .references(() => users.id),
  title: varchar("title", { length: 255 }),
  created_at: timestamp("created_at", { precision: 3 }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { precision: 3 }).notNull().defaultNow(),
});

export type HptChat = InferSelectModel<typeof hpt_chats>;

export const hpt_messages = pgTable("hpt_messages", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  chat_id: uuid("chat_id")
    .notNull()
    .references(() => hpt_chats.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 16 }).$type<HptMessageRole>().notNull(),
  content: text("content").notNull().default(""),
  parts: jsonb("parts").$type<unknown[]>().notNull().default([]),
  status: varchar("status", { length: 16 })
    .$type<HptMessageStatus>()
    .notNull()
    .default("done"),
  created_at: timestamp("created_at", { precision: 3 }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { precision: 3 }).notNull().defaultNow(),
});

export type HptMessage = InferSelectModel<typeof hpt_messages>;

export const hpt_files = pgTable(
  "hpt_files",
  {
    chat_id: uuid("chat_id")
      .notNull()
      .references(() => hpt_chats.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content").notNull(),
    updated_at: timestamp("updated_at", { precision: 3 })
      .notNull()
      .defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.chat_id, table.path] })],
);

export type HptFile = InferSelectModel<typeof hpt_files>;
