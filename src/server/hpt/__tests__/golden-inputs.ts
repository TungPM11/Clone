// Representative buildTurns inputs for the "no skills = unchanged" golden test.
const FENCE = "```";
const big = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => `const ${tag}${i} = ${i};`).join("\n");

export const goldenInputs = {
  noFiles: { history: [], files: [], userMessage: "make a landing page" },
  filesFit: {
    history: [
      { role: "user" as const, content: "hello" },
      { role: "assistant" as const, content: "Hi there." },
    ],
    files: [
      { path: "src/App.tsx", content: "export default function App() {}\n" },
      { path: "src/b.ts", content: `${FENCE}\nx\n` },
    ],
    userMessage: "add a button",
  },
  filesOverBudget: {
    history: [],
    files: [
      { path: "src/App.tsx", content: big(400, "a") },
      { path: "src/small.ts", content: "export const x = 1;" },
      { path: "src/huge.ts", content: big(900, "h") },
    ],
    userMessage: "change the title",
  },
  longHistory: {
    history: Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `message ${i} ${"x".repeat(900)}`,
    })),
    files: [{ path: "src/App.tsx", content: big(100, "c") }],
    userMessage: "continue",
  },
};
