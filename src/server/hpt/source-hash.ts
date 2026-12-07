import { createHash } from "node:crypto";

/** Short content hash: tells whether a file changed since the preview build. */
export function sourceHash(content: string): string {
  return createHash("sha256")
    .update(content, "utf8")
    .digest("hex")
    .slice(0, 16);
}
