import { DEFAULT_CONTEXT_CHARS, SANDBOX_PACKAGES } from "./limits";
import type { ChatTurn } from "./model";

export const MAX_HISTORY_MESSAGES = 6;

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
export const EDIT_REMINDER = `(Reply with one short sentence, then every file you change as a complete fenced code block whose first line is "// file: <path>". A change is only applied when you write the whole file.)`;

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

/** The files context turn plus ACK within `room` chars (smallest files shown first); [] if even the path list does not fit. */
function contextTurns(files: ProjectFile[], room: number): ChatTurn[] {
  if (files.length === 0) {
    return [];
  }
  const fits = (shown: Set<ProjectFile>) =>
    renderContext(files, shown).content.length + ACK.content.length <= room;
  const shown = new Set<ProjectFile>();
  if (!fits(shown)) {
    return [];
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

/**
 * Builds the chat turns sent to the model.
 *
 * Order: system, [files context as a user turn + short assistant
 * acknowledgment], last 6 history messages, new user message.
 *
 * Budget: the characters of all non-system turns (context turn, acknowledgment,
 * history, user message; `content.length`) never exceed `budget` (default
 * DEFAULT_CONTEXT_CHARS; the orchestrator passes `MODEL_CONTEXT_CHARS`),
 * unless the user message alone is larger, in which case only system + user
 * message are returned. Priority: user message, then file context (largest
 * files omitted first; all paths stay listed), then history (oldest dropped
 * first). If the context turn cannot fit even with no file contents, it is
 * left out entirely.
 */
export function buildTurns(input: {
  history: Message[];
  files: ProjectFile[];
  userMessage: string;
  budget?: number;
}): ChatTurn[] {
  const system: ChatTurn = { role: "system", content: SYSTEM_PROMPT };
  const plain: ChatTurn = { role: "user", content: input.userMessage };
  const user: ChatTurn =
    input.files.length > 0
      ? { role: "user", content: `${input.userMessage}\n\n${EDIT_REMINDER}` }
      : plain;
  let remaining = (input.budget ?? DEFAULT_CONTEXT_CHARS) - user.content.length;
  if (remaining <= 0) {
    return [system, plain];
  }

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
