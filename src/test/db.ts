import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { getDb } from "@/server/db/connection";
import { users } from "@/server/db/schema";

const MIGRATIONS_FOLDER = "src/server/db/migrations";

function testUrl(): string {
  const url = process.env.POSTGRES_URL;
  if (!url) {
    throw new Error(
      "POSTGRES_URL is not set for tests. Provide POSTGRES_URL_TEST or a .env.local with POSTGRES_URL.",
    );
  }
  // Guard: resetDb truncates tables, so it must never run on a non-test DB.
  if (!new URL(url).pathname.endsWith("_test")) {
    throw new Error(
      "Refusing to reset a database whose name does not end in _test",
    );
  }
  return url;
}

/** Migrates the test database, then empties every table the tests use. */
export async function resetDb(): Promise<void> {
  const url = testUrl();
  const connection = postgres(url, { max: 1 });
  try {
    await migrate(drizzle(connection), {
      migrationsFolder: MIGRATIONS_FOLDER,
    });
  } finally {
    await connection.end();
  }
  await getDb().execute(
    sql`TRUNCATE TABLE hpt_files, hpt_messages, hpt_chats, chat_ownerships, plugin_connections, env_variables, skills, users CASCADE`,
  );
}

let counter = 0;

export async function createTestUser(): Promise<string> {
  counter += 1;
  const [user] = await getDb()
    .insert(users)
    .values({ email: `test-${Date.now()}-${counter}@example.com` })
    .returning({ id: users.id });
  if (!user) {
    throw new Error("Failed to create test user");
  }
  return user.id;
}
