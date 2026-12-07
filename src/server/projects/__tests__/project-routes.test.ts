import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userId: "" }));

// next-auth cannot load under vitest; requireUserId is mocked below anyway.
vi.mock("@/server/auth/auth", () => ({ auth: vi.fn() }));
vi.mock("@/server/http/request", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/http/request")>()),
  requireUserId: vi.fn(async () => mocks.userId),
  assertSameOrigin: vi.fn(),
}));

import { PUT as moveChat } from "@/app/api/chats/[chatId]/project/route";
import { PATCH as rename } from "@/app/api/projects/[projectId]/route";
import { POST as create, GET as list } from "@/app/api/projects/route";
import {
  createChat,
  getChat,
  listFiles,
  upsertFiles,
} from "@/server/db/queries/hpt-store";
import { copyLatestFiles } from "@/server/db/queries/projects-store";
import { createTestUser, resetDb } from "@/test/db";

const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/x", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function newProject(name = "Profile") {
  const response = await create(json("POST", { name }));
  return (await response.json()) as { id: string; name: string };
}

describe("projects", () => {
  beforeEach(async () => {
    await resetDb();
    mocks.userId = await createTestUser();
  });

  it("creates, lists and renames a project of its owner only", async () => {
    const project = await newProject("  Profile  ");
    expect(project.name).toBe("Profile");
    expect((await create(json("POST", { name: " " }))).status).toBe(400);

    const params = { params: Promise.resolve({ projectId: project.id }) };
    const owner = mocks.userId;
    mocks.userId = await createTestUser();
    expect((await rename(json("PATCH", { name: "X" }), params)).status).toBe(
      404,
    );
    expect(await (await list()).json()).toEqual({ projects: [] });

    mocks.userId = owner;
    expect((await rename(json("PATCH", { name: "New" }), params)).status).toBe(
      200,
    );
    expect(await (await list()).json()).toMatchObject({
      projects: [{ id: project.id, name: "New" }],
    });
  });

  it("moves a chat, but not into someone else's project", async () => {
    const chat = await createChat(mocks.userId);
    const params = { params: Promise.resolve({ chatId: chat.id }) };
    const owner = mocks.userId;
    mocks.userId = await createTestUser();
    const foreign = await newProject();
    mocks.userId = owner;

    const refused = await moveChat(
      json("PUT", { projectId: foreign.id }),
      params,
    );
    expect(refused.status).toBe(404);

    const mine = await newProject();
    await moveChat(json("PUT", { projectId: mine.id }), params);
    expect((await getChat(chat.id))?.project_id).toBe(mine.id);
    await moveChat(json("PUT", { projectId: null }), params);
    expect((await getChat(chat.id))?.project_id).toBeNull();
  });

  it("starts a new chat from the project's newest code, as its own copy", async () => {
    const project = await newProject();
    const old = await createChat(mocks.userId, "old", project.id);
    await upsertFiles(old.id, [{ path: "src/App.tsx", content: "old" }]);
    const recent = await createChat(mocks.userId, "recent", project.id);
    await new Promise((done) => setTimeout(done, 5));
    await upsertFiles(recent.id, [{ path: "src/App.tsx", content: "recent" }]);

    const next = await createChat(mocks.userId, "next", project.id);
    await copyLatestFiles(project.id, next.id);
    expect((await listFiles(next.id)).files).toMatchObject([
      { path: "src/App.tsx", content: "recent" },
    ]);

    await upsertFiles(next.id, [{ path: "src/App.tsx", content: "changed" }]);
    expect((await listFiles(recent.id)).files).toMatchObject([
      { content: "recent" },
    ]);
  });
});
