import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limits";
import {
  DEFAULT_CONTEXT_CHARS,
  DEFAULT_SKILLS_CHARS,
  MIN_CONTEXT_CHARS,
  SANDBOX_PACKAGES,
} from "./limits";
import type { ChatTurn } from "./model";

export const MAX_HISTORY_MESSAGES = 6;
/** Lower bound of `maxMessageChars`, whatever the budget. */
export const MIN_MESSAGE_CHARS = 1_000;

/**
 * The longest user message the server accepts for a context budget: 3/4 of
 * it, so the file path list (always sent) and some file context still fit.
 * At least MIN_MESSAGE_CHARS, at most MAX_PROMPT_LENGTH (the composer's cap).
 */
export function maxMessageChars(budget: number): number {
  return Math.min(
    MAX_PROMPT_LENGTH,
    Math.max(MIN_MESSAGE_CHARS, Math.floor((budget * 3) / 4)),
  );
}

const FENCE = "```";

export const SYSTEM_PROMPT = `You are an expert React and TypeScript developer. You build small web apps from the user's requests.

Reply with a one or two sentence summary, then every file you create or change as a fenced code block. The first line inside each block must be "// file: <path>". Example of a correct reply:

I made a simple counter page.

${FENCE}tsx
// file: src/App.tsx
import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100">
      <button
        className="rounded-lg bg-blue-600 px-4 py-2 text-white"
        onClick={() => setCount(count + 1)}
      >
        Clicked {count} times
      </button>
    </div>
  );
}
${FENCE}

Rules:
- Use React with TypeScript. The entry file is src/App.tsx and it must default-export a component named App.
- Style only with Tailwind CSS utility classes. Do not write CSS files.
- Import only from these packages: ${SANDBOX_PACKAGES.join(", ")}, and your own files. Do not use any other package.
- Always output COMPLETE files. Never output diffs, "..." or comments like "rest unchanged". When you change a file, write the whole file again.
- Put no markdown fences inside file content. A line containing only ${FENCE} ends the block.
- Do not use external images, CDN links or network calls. Use inline SVG, emoji or lucide-react icons, and sample data in code.
- Do not output index.html, src/main.tsx or vite.config.ts; they already exist.
- Keep text outside the blocks to one or two short sentences, before or after the blocks. Write that text in the user's language.`;

type Message = { role: "user" | "assistant"; content: string };
type ProjectFile = { path: string; content: string };

const ACK: ChatTurn = {
  role: "assistant",
  content: "Understood. I will build on these files.",
};

/**
 * Appended to the user message when the project already has files. Saved
 * assistant turns hold only their summary sentence (the files are stored
 * apart), so a small model imitating them answers a follow-up with "I changed
 * it" and no file block; the reminder right before its reply prevents that.
 */
export const EDIT_REMINDER = `(Reply with one short sentence. Write files only if you change something: then write every file you change as a complete fenced code block whose first line is "// file: <path>". A change is only applied when you write the whole file. If the user only asks a question, just answer it.)`;

function renderFile(file: ProjectFile): string {
  return `${FENCE}\n// file: ${file.path}\n${file.content}${file.content.endsWith("\n") ? "" : "\n"}${FENCE}`;
}

function renderContext(
  files: ProjectFile[],
  shown: Set<ProjectFile>,
): ChatTurn {
  const included = files.filter((f) => shown.has(f));
  const omitted = files.filter((f) => !shown.has(f));
  const parts = [
    `These are the current files of the project (${files.length} in total).`,
  ];
  if (included.length > 0) {
    parts.push(included.map(renderFile).join("\n\n"));
  }
  if (omitted.length > 0) {
    parts.push(
      `These files also exist, but their contents are omitted because they are too large to show: ${omitted
        .map((f) => f.path)
        .join(
          ", ",
        )}. If the user asks to change one of them, write the complete new file.`,
    );
  }
  return { role: "user", content: parts.join("\n\n") };
}

/**
 * The files context turn plus ACK within `room` chars (smallest files shown
 * first). The path list is always included, even when it alone does not fit:
 * without it the model rewrites the app from scratch.
 */
function contextTurns(files: ProjectFile[], room: number): ChatTurn[] {
  if (files.length === 0) {
    return [];
  }
  const fits = (shown: Set<ProjectFile>) =>
    renderContext(files, shown).content.length + ACK.content.length <= room;
  const shown = new Set<ProjectFile>();
  if (!fits(shown)) {
    return [renderContext(files, shown), ACK];
  }
  const bySize = [...files].sort((a, b) => a.content.length - b.content.length);
  for (const file of bySize) {
    shown.add(file);
    if (!fits(shown)) {
      shown.delete(file);
      break;
    }
  }
  return [renderContext(files, shown), ACK];
}

type SkillInput = { name: string; description: string; content: string };

const SKILLS_HEADER = "Active skills (follow them when they apply):";
const SKILL_NAME_MAX = 60;
const SKILL_DESCRIPTION_MAX = 160;
const SKILL_EXCERPT_MAX = 400;
/** Blank line between the system prompt and the skills text. */
const SKILLS_SEPARATOR = "\n\n";

/** Fence sequences become `'''`: skill text must never open or close a file block. */
function neutralizeFences(text: string): string {
  return text.replace(/`{3,}/g, "'''");
}

/** At most `max` UTF-16 units of `text`, never splitting a surrogate pair. */
function cutUnits(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  let end = Math.max(0, max);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/** One line of at most `max` code points; truncated text ends with "…". */
function singleLine(text: string, max: number): string {
  const flat = neutralizeFences(text)
    .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const points = Array.from(flat);
  if (points.length <= max) {
    return flat;
  }
  return `${points
    .slice(0, max - 1)
    .join("")
    .trimEnd()}…`;
}

/** The skill body: front matter removed, whitespace collapsed within lines. */
function excerptSource(content: string): string {
  const lines = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  let body = lines;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
    if (end > 0) {
      body = lines.slice(end + 1);
    }
  }
  return neutralizeFences(body.join("\n"))
    .split("\n")
    .map((line) =>
      line
        .replace(/[\p{Cc}\u2028\u2029]/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * The enabled-skills text for the end of the system turn, at most `budget`
 * characters (`used` is exactly `text.length`). First the header and one
 * "- name: description" line per skill in order (a line that does not fit is
 * omitted with every later one), then, while room remains, a short excerpt of
 * each included skill's body.
 *
 * Skill text is user-controlled and lands in the system turn. That is
 * accepted: a user only shapes their own prompts, and the budget bounds the
 * damage. Fence sequences are neutralised so a skill cannot open or close a
 * file block (the "// file:" protocol uses bare fences).
 */
export function renderSkills(
  skills: SkillInput[],
  budget: number,
): { text: string; used: number } {
  const none = { text: "", used: 0 };
  if (skills.length === 0 || !(budget > 0)) {
    return none;
  }
  let text = SKILLS_HEADER;
  const included: { name: string; content: string }[] = [];
  for (const skill of skills) {
    const name = singleLine(skill.name, SKILL_NAME_MAX);
    if (name === "") {
      continue;
    }
    const description = singleLine(skill.description, SKILL_DESCRIPTION_MAX);
    const line = description === "" ? `- ${name}` : `- ${name}: ${description}`;
    if (text.length + 1 + line.length > budget) {
      break;
    }
    text += `\n${line}`;
    included.push({ name, content: skill.content });
  }
  if (included.length === 0) {
    return none;
  }
  for (const { name, content } of included) {
    const head = `\n## ${name}\n`;
    const room = Math.min(
      SKILL_EXCERPT_MAX,
      budget - text.length - head.length,
    );
    if (room <= 0) {
      break;
    }
    const excerpt = cutUnits(excerptSource(content), room).trimEnd();
    if (excerpt === "") {
      continue;
    }
    text += head + excerpt;
  }
  return { text, used: text.length };
}

/**
 * Builds the chat turns sent to the model.
 *
 * Order: system, [files context as a user turn + short assistant
 * acknowledgment], last 6 history messages, new user message.
 *
 * Budget: the characters of all non-system turns (context turn, acknowledgment,
 * history, user message; `content.length`) never exceed `budget` (default
 * DEFAULT_CONTEXT_CHARS; the orchestrator passes `MODEL_CONTEXT_CHARS`),
 * except that the file path list is always sent. Priority: user message,
 * then the path list, then file contents (largest files omitted first), then
 * history (oldest dropped first). The routes reject user messages over
 * `maxMessageChars(budget)`, so the path list normally fits.
 *
 * Skills: `renderSkills` text (at most `skillsBudget`, default
 * DEFAULT_SKILLS_CHARS, blank-line separator included) is appended to the end
 * of the system turn, and the characters it adds are taken out of `budget`
 * (not below MIN_CONTEXT_CHARS) so the total prompt stays in the model window.
 * Without skills the output is exactly what it was before skills existed.
 *
 * Tools: `toolsNote` is appended after the skills, and `reserved` characters
 * (tool definitions and results, sent outside these turns) are taken out of
 * `budget` the same way.
 */
export function buildTurns(input: {
  history: Message[];
  files: ProjectFile[];
  userMessage: string;
  budget?: number;
  skills?: SkillInput[];
  skillsBudget?: number;
  toolsNote?: string;
  reserved?: number;
}): ChatTurn[] {
  const skillsText = renderSkills(
    input.skills ?? [],
    (input.skillsBudget ?? DEFAULT_SKILLS_CHARS) - SKILLS_SEPARATOR.length,
  ).text;
  const system: ChatTurn = {
    role: "system",
    content: [SYSTEM_PROMPT, skillsText, input.toolsNote]
      .filter(Boolean)
      .join(SKILLS_SEPARATOR),
  };
  const budget = input.budget ?? DEFAULT_CONTEXT_CHARS;
  const added =
    system.content.length - SYSTEM_PROMPT.length + (input.reserved ?? 0);
  const contextBudget =
    added > 0
      ? Math.max(Math.min(budget, MIN_CONTEXT_CHARS), budget - added)
      : budget;
  const user: ChatTurn =
    input.files.length > 0
      ? { role: "user", content: `${input.userMessage}\n\n${EDIT_REMINDER}` }
      : { role: "user", content: input.userMessage };
  let remaining = contextBudget - user.content.length;

  const context = contextTurns(input.files, remaining);
  for (const turn of context) {
    remaining -= turn.content.length;
  }

  const kept: ChatTurn[] = [];
  for (const message of input.history.slice(-MAX_HISTORY_MESSAGES).reverse()) {
    if (message.content.length > remaining) {
      break;
    }
    remaining -= message.content.length;
    kept.unshift({ role: message.role, content: message.content });
  }

  return [system, ...context, ...kept, user];
}
