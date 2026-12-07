export const MAX_FILES = 40;
export const MAX_FILE_BYTES = 200_000;
export const MAX_PATH_LENGTH = 200;

/**
 * Character budget for everything sent to the model except the system prompt
 * (file context, history, user message). Configurable with
 * `MODEL_CONTEXT_CHARS`; the default is sized for Ollama's default context
 * window of 4096 tokens, which must hold the prompt AND the reply:
 *
 *   4096 tokens window
 *   - ~550 tokens system prompt (1 634 chars at ~3 chars/token) + chat template
 *   - ~1 500 tokens left for the reply (a 1-5 KB file rewritten in full)
 *   = ~2 000 tokens for the other turns, x ~3 chars/token (code) = ~6 000 chars
 *
 * Larger projects still work: the largest files' contents are omitted (their
 * paths stay listed) and the model is asked to write whole files. Raise it
 * together with Ollama's window (`OLLAMA_CONTEXT_LENGTH`): 8192 tokens ->
 * ~16 000 chars, 16384 tokens -> ~40 000 chars.
 */
export const DEFAULT_CONTEXT_CHARS = 6_000;
/** Bounds accepted for `MODEL_CONTEXT_CHARS`. */
export const MIN_CONTEXT_CHARS = 1_000;
export const MAX_CONTEXT_CHARS = 1_000_000;

/**
 * Characters of the system turn given to the user's enabled skills (names and
 * descriptions first, short excerpts only if room remains). Configurable with
 * `SKILLS_CHARS`; 0 disables skills. The project-context budget shrinks by
 * the characters the skills use, so the whole prompt stays in the window.
 */
export const DEFAULT_SKILLS_CHARS = 1_200;
/** Bounds accepted for `SKILLS_CHARS`. */
export const MIN_SKILLS_CHARS = 0;
export const MAX_SKILLS_CHARS = 20_000;

/** Packages generated code may import (single source of truth). */
export const SANDBOX_PACKAGES = [
  "react",
  "react-dom",
  "lucide-react",
  "clsx",
] as const;
