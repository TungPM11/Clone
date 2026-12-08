# Local model setup

HPT generates code with a model served by any OpenAI-compatible server. The
default is [Ollama](https://ollama.com) on the same machine with
`qwen2.5-coder:7b`. Nothing leaves your computer and no API key is needed.

## 1. Install Ollama (Windows)

```powershell
winget install Ollama.Ollama
```

The installer starts the Ollama server in the background (tray icon). It
listens on `http://localhost:11434`. If `ollama` is not on your `PATH` yet,
open a new terminal or use the full path,
`%LOCALAPPDATA%\Programs\Ollama\ollama.exe`.

macOS and Linux: see <https://ollama.com/download>.

## 2. Pull the model

```bash
ollama pull qwen2.5-coder:7b     # about 4.7 GB
```

## 3. Health check

```bash
curl http://localhost:11434/v1/models
```

The answer must list `qwen2.5-coder:7b`. HPT runs the same check before every
new chat or message and answers `503` with a readable message when it fails.

`ollama ps` shows whether the model is loaded and how it is split between GPU
and CPU (for example `55%/45% CPU/GPU` when it does not fit in VRAM).

## 4. Configure HPT (optional)

The defaults need no configuration. To change them, set these in `.env.local`:

| Variable | Default | Meaning |
|---|---|---|
| `MODEL_BASE_URL` | `http://localhost:11434/v1` | OpenAI-compatible base URL (must serve `/models` and `/chat/completions`) |
| `MODEL_NAME` | `qwen2.5-coder:7b` | Model id as the server lists it |
| `MODEL_API_KEY` | unset | Bearer token, only for servers that require one |
| `MODEL_IDLE_TIMEOUT_MS` | `180000` | Cancel a reply when the model sends nothing for this long (covers loading the model and every gap between tokens; a thinking model's reasoning counts as output) |
| `MODEL_CONTEXT_CHARS` | `6000` | Characters of files, history and message per prompt besides the system prompt; sized for Ollama's default 4096-token window (see Troubleshooting) |
| `MODEL_TOOLS` | unset | `1` if the model can call tools: custom MCP servers' read-only tools are offered to it (see [plugins.md](plugins.md#tools-from-custom-mcp-servers)) |
| `SKILLS_CHARS` | `1200` | Characters of the system prompt for your enabled [skills](plugins.md); the file context shrinks by the same amount (`0` disables skills, maximum `20000`) |

Restart `pnpm dev` after changing `.env.local`.

### A smaller, faster model

On a laptop GPU with 4 GB of VRAM the 7B model does not fit entirely on the
GPU and runs at a few tokens per second. The 3B model fits and is roughly
twice as fast, at the cost of more mistakes:

```bash
ollama pull qwen2.5-coder:3b
```

```env
MODEL_NAME=qwen2.5-coder:3b
```

### A remote OpenAI-compatible server

Any server that implements the OpenAI chat completions API with streaming
works (vLLM, LM Studio, llama.cpp server, OpenRouter, a hosted provider):

```env
MODEL_BASE_URL=https://my-server.example.com/v1
MODEL_NAME=the-model-id
MODEL_API_KEY=...
```

Generated code then leaves your machine: only the prompt, the chat history and
the project files are sent, never your database or other users' data.

## Troubleshooting

**"The local model isn't running ... unavailable: connection failed" (503).**
Ollama is not running. Start it from the Start menu or run `ollama serve`, then
check `curl http://localhost:11434/v1/models`.

**"The model "qwen2.5-coder:7b" is not available" (503).** The server runs but
the model is not pulled: `ollama pull qwen2.5-coder:7b`, or set `MODEL_NAME` to
a model that `ollama list` shows.

**"did not start answering within 180 s" or "stopped sending output for 180 s"
(503).** The model is loading or overloaded. Ollama sends nothing until the
model is in memory; a cold load of the 7B model took over 2 minutes on an
i7-10750H with a GTX 1650 (4 GB). Try again (the model stays loaded for 5
minutes after use; set the `OLLAMA_KEEP_ALIVE` environment variable of Ollama,
for example `30m`, to keep it longer), use the 3B model, or raise
`MODEL_IDLE_TIMEOUT_MS`.

**The preview says the sandbox image is missing / builds fail at once.** Build
the image once: `pnpm sandbox:image` (needs Docker and network the first time).
`docker images hpt-sandbox` must show the tag `1`.

**Docker is not running.** Start Docker Desktop and wait until `docker ps`
works. The preview shows the build error until then; the chat itself works.

**Generation is slow.** Expect 3 to 8 tokens per second for the 7B model on a
4 GB GPU, so a landing page (1 000 to 2 000 tokens) takes several minutes.
Close other GPU-heavy apps, use the 3B model, or point `MODEL_BASE_URL` at a
faster server. You can leave the chat page: the reply keeps generating on the
server and the page picks it up again when you come back.

**Follow-ups on a larger project miss file contents.** Ollama runs models
with a 4 096-token context window by default (`ollama ps` shows it), shared by
the prompt and the reply. When a prompt does not fit, Ollama may truncate it
and the reply quality drops, without an error. HPT avoids that with a budget:
besides the system prompt it sends at most `MODEL_CONTEXT_CHARS` characters
(default 6 000, about 2 000 tokens, leaving about 1 500 tokens for the reply).
In a project larger than that, the contents of the largest files are left out
(their paths stay listed) and the model is asked to rewrite whole files, so
edits to those files are less reliable. To send more, raise Ollama's window
and the budget together, then restart both Ollama and `pnpm dev`:

| `OLLAMA_CONTEXT_LENGTH` | `MODEL_CONTEXT_CHARS` |
|---|---|
| 4096 (default) | 6000 (default) |
| 8192 | 16000 |
| 16384 | 40000 |

On Windows: `setx OLLAMA_CONTEXT_LENGTH 8192`. A larger window needs more
memory and is slower on a 4 GB GPU.

## Reference run

Measured on 2026-12-06 on an i7-10750H laptop with 15.8 GB RAM and a GTX 1650
(4 GB VRAM), Ollama 0.40.21, `qwen2.5-coder:7b` (5.2 GB loaded, split
55%/45% CPU/GPU, context 4096):

| Step | Time |
|---|---|
| Cold model load (first request after Ollama idled) | 134 s before the first byte |
| First prompt, warm ("Tạo một landing page đơn giản giới thiệu công ty HPT, màu đỏ bordeaux"): one `src/App.tsx`, 1 KB | 62 s total |
| Follow-up edit (heading and background colour) | first token about 2 s, 68 s total |
| Follow-up adding services, contact and footer (2.8 KB file) | 185 s total, about 5 tokens/s |
| Sandbox build of each version | about 3 s |

What worked: streaming text and the file list while generating, the redirect
from the home page to the chat while the reply keeps streaming, the preview
building and reloading to each new version, follow-up edits, and Stop (the
reply is marked stopped, the half-written file is discarded and the preview
keeps the last good version).

Model quality: the code always compiled in this run, but the 7B model makes
design mistakes, for example white text on white cards, `bg-red-600` for
"bordeaux" until a hex colour was given, applying only part of a multi-part
request, and answering in English to a Vietnamese follow-up. Precise
requests (exact text, Tailwind classes or hex colours) work best.
