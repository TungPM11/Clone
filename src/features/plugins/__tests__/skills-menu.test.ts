import { describe, expect, it } from "vitest";
import {
  EXTERNAL_LINK_ATTRS,
  SKILLS_MENU_ITEMS,
  SKILLS_SH_URL,
} from "../lib/skills-menu";

describe("SKILLS_MENU_ITEMS", () => {
  it("has exactly the three reference items, in order", () => {
    expect(SKILLS_MENU_ITEMS.map((item) => item.label)).toEqual([
      "Create a skill",
      "Import from ZIP",
      "View all on skills.sh",
    ]);
    expect(SKILLS_MENU_ITEMS.map((item) => item.id)).toEqual([
      "create",
      "import",
      "skills-sh",
    ]);
  });

  it("links only the last item, to https://skills.sh", () => {
    expect(SKILLS_MENU_ITEMS[0]).toEqual({
      id: "create",
      label: "Create a skill",
    });
    expect(SKILLS_MENU_ITEMS[1]).toEqual({
      id: "import",
      label: "Import from ZIP",
    });
    expect(SKILLS_MENU_ITEMS[2]).toEqual({
      id: "skills-sh",
      label: "View all on skills.sh",
      href: "https://skills.sh",
    });
    expect(SKILLS_SH_URL).toBe("https://skills.sh");
  });

  it("opens external links in a new tab without opener or referrer", () => {
    expect(EXTERNAL_LINK_ATTRS).toEqual({
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });
});
