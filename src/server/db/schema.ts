import type { InferSelectModel } from "drizzle-orm";
import {
  boolean,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { CatalogKind } from "@/server/plugins/catalog";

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

/** A named group of chats that work on the same site. */
export const hpt_projects = pgTable("hpt_projects", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  user_id: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  created_at: timestamp("created_at", { precision: 3 }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { precision: 3 }).notNull().defaultNow(),
});

export type HptProject = InferSelectModel<typeof hpt_projects>;

export const hpt_chats = pgTable("hpt_chats", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  user_id: uuid("user_id")
    .notNull()
    .references(() => users.id),
  title: varchar("title", { length: 255 }),
  project_id: uuid("project_id").references(() => hpt_projects.id, {
    onDelete: "set null",
  }),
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

export const plugin_connections = pgTable(
  "plugin_connections",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    user_id: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 16 }).$type<CatalogKind>().notNull(),
    catalog_id: varchar("catalog_id", { length: 128 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    config: jsonb("config")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    secret_encrypted: text("secret_encrypted"),
    created_at: timestamp("created_at", { precision: 3 })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { precision: 3 })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.user_id, table.kind, table.catalog_id)],
);

export const env_variables = pgTable(
  "env_variables",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    user_id: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 128 }).notNull(),
    value_encrypted: text("value_encrypted").notNull(),
    created_at: timestamp("created_at", { precision: 3 })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { precision: 3 })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.user_id, table.name)],
);

export type SkillSource = "catalog" | "custom" | "zip";

export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().notNull().defaultRandom(),
    user_id: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    description: text("description").notNull(),
    content: text("content").notNull(),
    source: varchar("source", { length: 16 }).$type<SkillSource>().notNull(),
    catalog_id: varchar("catalog_id", { length: 128 }),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { precision: 3 })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { precision: 3 })
      .notNull()
      .defaultNow(),
  },
  (table) => [unique().on(table.user_id, table.slug)],
);
