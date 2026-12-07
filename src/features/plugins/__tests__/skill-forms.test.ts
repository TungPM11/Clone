import { describe, expect, it } from "vitest";
import {
  MAX_SKILL_CONTENT_BYTES,
  MAX_SKILL_DESCRIPTION_LENGTH,
  MAX_SKILL_NAME_LENGTH,
  MAX_ZIP_BYTES,
} from "@/lib/plugins/rules";
import {
  catalogSkillFor,
  formatCount,
  ownSkills,
  skillFileOk,
  skillFormErrors,
  skillSourceLabel,
  validateSkillContent,
  validateSkillDescription,
  validateSkillName,
  withSkill,
  withSkillEnabled,
} from "../lib/skill-forms";
import type { PublicSkill } from "../lib/types";

function skill(overrides: Partial<PublicSkill> = {}): PublicSkill {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "my-skill",
    name: "My skill",
    description: "",
    source: "custom",
    catalogId: null,
    enabled: true,
    contentChars: 10,
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...overrides,
  };
}

describe("skillFileOk", () => {
  it("rejects an empty file", () => {
    expect(skillFileOk({ name: "a.zip", size: 0 })).toBe("The file is empty");
  });

  it("accepts up to 1 MiB and rejects one byte more", () => {
    expect(MAX_ZIP_BYTES).toBe(1_048_576);
    expect(skillFileOk({ name: "a.zip", size: 1 })).toBeNull();
    expect(skillFileOk({ name: "a.zip", size: 1_048_576 })).toBeNull();
    expect(skillFileOk({ name: "a.zip", size: 1_048_577 })).toBe(
      "The ZIP file is larger than 1 MB",
    );
  });

  it("requires a .zip extension, case-insensitively", () => {
    expect(skillFileOk({ name: "SKILL.ZIP", size: 10 })).toBeNull();
    expect(skillFileOk({ name: "skill.zip.txt", size: 10 })).toBe(
      "Choose a .zip file",
    );
    expect(skillFileOk({ name: "skill", size: 10 })).toBe("Choose a .zip file");
  });
});

describe("skill form validators", () => {
  it("name: required, not whitespace-only, at most 160 characters", () => {
    expect(MAX_SKILL_NAME_LENGTH).toBe(160);
    expect(validateSkillName("")).toBe("Enter a name");
    expect(validateSkillName("   \t ")).toBe("Enter a name");
    expect(validateSkillName("a")).toBeNull();
    expect(validateSkillName("a".repeat(160))).toBeNull();
    expect(validateSkillName("a".repeat(161))).toBe(
      "The name must be at most 160 characters",
    );
  });

  it("description: optional, at most 1000 characters", () => {
    expect(MAX_SKILL_DESCRIPTION_LENGTH).toBe(1000);
    expect(validateSkillDescription("")).toBeNull();
    expect(validateSkillDescription("d".repeat(1000))).toBeNull();
    expect(validateSkillDescription("d".repeat(1001))).toBe(
      "The description must be at most 1000 characters",
    );
  });

  it("content: required, not whitespace-only, at most 100 KB of UTF-8", () => {
    expect(MAX_SKILL_CONTENT_BYTES).toBe(102_400);
    expect(validateSkillContent("")).toBe("Enter the instructions");
    expect(validateSkillContent(" \n ")).toBe("Enter the instructions");
    expect(validateSkillContent("x")).toBeNull();
    expect(validateSkillContent("x".repeat(102_400))).toBeNull();
    expect(validateSkillContent("x".repeat(102_401))).toBe(
      "The instructions must be at most 100 KB",
    );
    // 3 bytes per character in UTF-8: 34 134 characters exceed 102 400 bytes.
    expect(validateSkillContent("€".repeat(34_134))).toBe(
      "The instructions must be at most 100 KB",
    );
    expect(validateSkillContent("€".repeat(34_133))).toBeNull();
  });

  it("skillFormErrors combines the three fields", () => {
    expect(
      skillFormErrors({ name: "n", description: "", content: "c" }),
    ).toEqual({ name: null, description: null, content: null });
    expect(
      skillFormErrors({ name: " ", description: "", content: "" }),
    ).toEqual({
      name: "Enter a name",
      description: null,
      content: "Enter the instructions",
    });
  });

  it("formatCount groups thousands with a space", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(999)).toBe("999");
    expect(formatCount(1234)).toBe("1 234");
    expect(formatCount(102_400)).toBe("102 400");
    expect(formatCount(1_048_576)).toBe("1 048 576");
  });
});

describe("skill list helpers", () => {
  const catalog = skill({
    id: "22222222-2222-4222-8222-222222222222",
    source: "catalog",
    catalogId: "web-design-guidelines",
  });
  const custom = skill({ id: "a", source: "custom" });
  const zip = skill({ id: "b", source: "zip" });

  it("finds the connected catalog skill by catalog id", () => {
    expect(catalogSkillFor([custom, catalog], "web-design-guidelines")).toBe(
      catalog,
    );
    expect(catalogSkillFor([custom, catalog], "other")).toBeUndefined();
    // A custom skill never stands for a catalog entry, even with the same id.
    expect(
      catalogSkillFor(
        [skill({ source: "custom", catalogId: "web-design-guidelines" })],
        "web-design-guidelines",
      ),
    ).toBeUndefined();
  });

  it("lists the user's own (custom and ZIP) skills in order", () => {
    expect(ownSkills([custom, catalog, zip])).toEqual([custom, zip]);
  });

  it("labels the sources", () => {
    expect(skillSourceLabel("custom")).toBe("Custom");
    expect(skillSourceLabel("zip")).toBe("ZIP");
    expect(skillSourceLabel("catalog")).toBe("skills.sh");
  });

  it("withSkillEnabled flips one skill and keeps the others", () => {
    const next = withSkillEnabled({ skills: [custom, zip] }, "b", false);
    expect(next.skills.map((s) => s.enabled)).toEqual([true, false]);
    expect(next.skills[0]).toBe(custom);
    expect(withSkillEnabled(undefined, "b", false)).toEqual({ skills: [] });
  });

  it("withSkill replaces a skill by id or appends it", () => {
    const updated = { ...zip, enabled: false };
    expect(withSkill({ skills: [custom, zip] }, updated).skills).toEqual([
      custom,
      updated,
    ]);
    expect(withSkill({ skills: [custom] }, zip).skills).toEqual([custom, zip]);
    expect(withSkill(undefined, zip).skills).toEqual([zip]);
  });
});
