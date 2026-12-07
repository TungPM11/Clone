import { describe, expect, it } from "vitest";
import { groupChats } from "../group";

const project = (id: string, day: number) => ({
  id,
  name: id,
  createdAt: `2026-01-0${day}`,
  updatedAt: `2026-01-0${day}`,
});
const chat = (id: string, day: number, projectId?: string) => ({
  id,
  privacy: "private" as const,
  createdAt: `2026-01-0${day}`,
  metadata: (projectId ? { projectId } : {}) as Record<string, string>,
});

describe("groupChats", () => {
  it("puts chats under their project and the rest in drafts", () => {
    const { drafts, groups } = groupChats(
      [project("old", 1), project("new", 2)],
      [chat("a", 5, "old"), chat("b", 3), chat("c", 3, "gone")],
    );
    expect(drafts.map((item) => item.id)).toEqual(["b", "c"]);
    // A project's latest chat counts as its latest activity.
    expect(groups.map((group) => group.project.id)).toEqual(["old", "new"]);
    expect(groups[0]?.chats.map((item) => item.id)).toEqual(["a"]);
  });
});
