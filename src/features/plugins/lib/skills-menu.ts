/** The "Connect skill" dropdown, in the reference order. */

export const SKILLS_SH_URL = "https://skills.sh";

export const SKILLS_MENU_ITEMS = [
  { id: "create", label: "Create a skill" },
  { id: "import", label: "Import from ZIP" },
  { id: "skills-sh", label: "View all on skills.sh", href: SKILLS_SH_URL },
] as const;

export type SkillsMenuItemId = (typeof SKILLS_MENU_ITEMS)[number]["id"];

/** Attributes of every external link on the page (new tab, no opener). */
export const EXTERNAL_LINK_ATTRS = {
  target: "_blank",
  rel: "noopener noreferrer",
} as const;
