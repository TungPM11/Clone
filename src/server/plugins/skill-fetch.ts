import "server-only";

import { HttpError } from "@/server/http/errors";
import { BodyTooLargeError, discardBody, readCappedBytes } from "./capped-read";
import type { CatalogEntry } from "./catalog";

// Downloads a catalog skill's SKILL.md from the fixed host
// raw.githubusercontent.com. The path comes from the captured catalog
// (`skill.source` = owner/repo/path), never from the request, and is
// validated strictly before any URL is built. Messages never contain
// anything the upstream service sent back.

export const SKILL_FETCH_HOST = "raw.githubusercontent.com";
export const SKILL_FETCH_TIMEOUT_MS = 10_000;
export const MAX_SKILL_FETCH_BYTES = 200 * 1024;
const BRANCHES = ["main", "master"] as const;

const SOURCE =
  /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)$/;

export class SkillFetchError extends HttpError {
  constructor(message: string) {
    super(502, message);
    this.name = "SkillFetchError";
  }
}

const invalidSource = () =>
  new SkillFetchError("This catalog skill has an invalid source");
const unavailable = (timedOut: boolean) =>
  new SkillFetchError(
    timedOut
      ? `Could not download this skill from GitHub (timed out after ${SKILL_FETCH_TIMEOUT_MS / 1000} s)`
      : "Could not download this skill from GitHub",
  );
const notFound = () =>
  new SkillFetchError("Could not find this skill's SKILL.md on GitHub");
const tooLarge = () =>
  new SkillFetchError("The skill file on GitHub is larger than 200 KB");
const notText = () =>
  new SkillFetchError("The skill file on GitHub is not valid UTF-8 text");

let fetchOverride: typeof fetch | null = null;

/** Test hook: replaces the fetch used by fetchCatalogSkill (null resets). */
export function setSkillFetchForTests(fn: typeof fetch | null): void {
  fetchOverride = fn;
}

/** The candidate URLs, in order, or throws before any request is made. */
export function catalogSkillUrls(entry: CatalogEntry): URL[] {
  const source = entry.skill?.source;
  const match = typeof source === "string" ? SOURCE.exec(source) : null;
  if (!(source && match)) {
    throw invalidSource();
  }
  if (
    source.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw invalidSource();
  }
  const [, owner, repo, path] = match;
  return BRANCHES.map((branch) => {
    const url = new URL(
      `https://${SKILL_FETCH_HOST}/${owner}/${repo}/${branch}/${path}/SKILL.md`,
    );
    if (
      url.protocol !== "https:" ||
      url.host !== SKILL_FETCH_HOST ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw invalidSource();
    }
    return url;
  });
}

function isTimeout(signal: AbortSignal): boolean {
  return (
    signal.aborted &&
    (signal.reason as { name?: unknown } | undefined)?.name === "TimeoutError"
  );
}

/**
 * Returns the SKILL.md text: `main` first, `master` on a 404. One 10 s
 * timeout covers both requests and the body; the body is capped at 200 KB
 * while streaming; redirects are errors; only HTTP 200 is accepted.
 */
export async function fetchCatalogSkill(
  entry: CatalogEntry,
  fetchImpl: typeof fetch = fetchOverride ?? fetch,
): Promise<string> {
  const urls = catalogSkillUrls(entry);
  const signal = AbortSignal.timeout(SKILL_FETCH_TIMEOUT_MS);

  let bytes: Uint8Array | null = null;
  try {
    for (const url of urls) {
      const response = await fetchImpl(url.href, {
        method: "GET",
        headers: { Accept: "text/plain", "User-Agent": "hpt" },
        redirect: "error",
        signal,
        cache: "no-store",
      });
      if (response.status === 404) {
        await discardBody(response);
        continue;
      }
      if (response.status !== 200) {
        await discardBody(response);
        throw unavailable(false);
      }
      bytes = await readCappedBytes(response, MAX_SKILL_FETCH_BYTES, signal);
      break;
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    if (error instanceof BodyTooLargeError) {
      throw tooLarge();
    }
    // Deliberately drop the cause: it may echo request or upstream details.
    throw unavailable(isTimeout(signal));
  }
  if (bytes === null) {
    throw notFound();
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw notText();
  }
  if (text.includes("\0")) {
    throw notText();
  }
  return text;
}
