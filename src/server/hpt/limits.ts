export const MAX_FILES = 40;
export const MAX_FILE_BYTES = 200_000;
export const MAX_PATH_LENGTH = 200;
export const MAX_CONTEXT_CHARS = 24_000;

/** Packages generated code may import (single source of truth). */
export const SANDBOX_PACKAGES = [
  "react",
  "react-dom",
  "lucide-react",
  "clsx",
] as const;
